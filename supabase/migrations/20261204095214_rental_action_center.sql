BEGIN;

-- Read-only participant preview. The existing workflow performs every write and
-- independently rechecks the current authorization, lifecycle and ledger.
CREATE FUNCTION public.rental_action_center(
  p_role text, p_listing_id uuid DEFAULT NULL, p_surface text DEFAULT 'all'
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  today date := (now() AT TIME ZONE 'Asia/Manila')::date;
  owner_view boolean := p_role = 'owner';
  row_limit integer := CASE WHEN p_surface = 'all' THEN 6 ELSE 3 END;
  result jsonb;
BEGIN
  IF actor IS NULL OR p_role IS NULL OR p_role NOT IN ('renter', 'owner')
    OR p_surface IS NULL OR p_surface NOT IN ('all', 'overview', 'rentals', 'payments', 'calendar')
    OR (p_listing_id IS NULL AND p_surface <> 'all')
    OR (p_listing_id IS NOT NULL AND (NOT owner_view OR NOT EXISTS (
      SELECT FROM public.listings l WHERE l.id = p_listing_id AND l.owner_id = actor
    ))) THEN
    RAISE EXCEPTION 'Action center unavailable.' USING ERRCODE = '42501';
  END IF;

  WITH bookings AS MATERIALIZED (
    SELECT b.id, b.listing_id, b.owner_id, b.renter_id, b.status, b.start_date, b.end_date,
      b.created_at, b.updated_at, b.stay, b.renewal_of, b.lease_snapshot, b.secure_payment_required,
      l.title, a.id AS agreement_id, a.owner_accepted_at, a.renter_accepted_at,
      a.secure_contract IS NOT NULL AS has_contract,
      coalesce((a.secure_contract->'lease_billing'->>'advance_months')::int, 1) AS advance_periods,
      h.review_status AS handover_status, h.renter_ack_at, h.owner_confirmed_at,
      r.id AS return_id, r.renter_response, r.submitted_at AS return_submitted_at,
      d.opened_at AS dispute_opened_at, c.requested_at AS cancellation_requested_at,
      hold.requested_at AS hold_requested_at, s.settled_at, renewal.approved_at,
      (d.booking_id IS NULL AND c.booking_id IS NULL AND hold.booking_id IS NULL AND s.booking_id IS NULL) AS unrestricted
    FROM public.bookings b
    LEFT JOIN public.listings l ON l.id = b.listing_id
    LEFT JOIN LATERAL (
      SELECT a.id, a.owner_accepted_at, a.renter_accepted_at, a.secure_contract
      FROM public.rental_agreements a WHERE a.booking_id = b.id ORDER BY a.version DESC LIMIT 1
    ) a ON b.status = 'accepted'
    LEFT JOIN LATERAL (
      SELECT h.review_status, h.renter_ack_at, h.owner_confirmed_at
      FROM public.secure_handover_evidence h WHERE h.booking_id = b.id
      ORDER BY (h.review_status = 'rejected'), h.submitted_at DESC, h.id LIMIT 1
    ) h ON b.status = 'accepted'
    LEFT JOIN public.secure_returns r ON r.booking_id = b.id
    LEFT JOIN public.secure_dispute_cases d ON d.booking_id = b.id AND d.status <> 'resolved'
    LEFT JOIN public.secure_cancellation_requests c ON c.booking_id = b.id
    LEFT JOIN public.secure_release_holds hold ON hold.booking_id = b.id
    LEFT JOIN public.secure_transaction_settlements s ON s.booking_id = b.id
    LEFT JOIN LATERAL (
      SELECT e.recorded_at AS approved_at FROM public.rental_application_events e
      WHERE NOT owner_view AND b.renewal_of IS NOT NULL AND b.status = 'accepted'
        AND e.booking_id = b.id AND e.status = 'accepted'
      ORDER BY e.id DESC LIMIT 1
    ) renewal ON true
    WHERE ((owner_view AND b.owner_id = actor) OR (NOT owner_view AND b.renter_id = actor))
      AND (p_listing_id IS NULL OR b.listing_id = p_listing_id)
      AND (b.status = 'accepted' OR (owner_view AND b.status = 'pending')
        OR (NOT owner_view AND b.status IN ('completed', 'cancelled') AND s.settled_at >= now() - interval '7 days'))
  ), payable AS MATERIALIZED (
    SELECT o.id, o.booking_id, o.kind, o.installment_no, o.due_date, o.amount_centavos,
      o.kind = 'deposit' OR o.installment_no <= b.advance_periods AS initial,
      EXISTS (SELECT FROM public.secure_checkout_attempts attempt
        WHERE attempt.obligation_id = o.id AND attempt.status = 'pending') AS pending
    FROM bookings b
    JOIN public.secure_payment_obligations o ON o.booking_id = b.id AND o.agreement_id = b.agreement_id
    WHERE p_surface <> 'calendar' AND b.status = 'accepted' AND b.secure_payment_required
      AND b.has_contract AND b.owner_accepted_at IS NOT NULL AND b.renter_accepted_at IS NOT NULL AND b.unrestricted
      AND NOT EXISTS (SELECT FROM public.secure_funding_events f WHERE f.obligation_id = o.id)
      AND NOT EXISTS (SELECT FROM public.secure_terminal_allocations t WHERE t.obligation_id = o.id)
      AND (o.due_date <= today + 30 OR (NOT owner_view AND (o.kind = 'deposit' OR o.installment_no <= b.advance_periods)))
      AND (owner_view OR (
        (SELECT count(*) FROM public.profiles p WHERE p.id IN (b.renter_id, b.owner_id)
          AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL) = 2
        AND (o.kind = 'deposit' OR o.installment_no = 1 OR NOT EXISTS (
          SELECT FROM public.secure_payment_obligations prior
          WHERE prior.booking_id = b.id AND (prior.kind = 'deposit'
            OR (prior.kind = 'rental' AND prior.installment_no < o.installment_no))
            AND NOT EXISTS (SELECT FROM public.secure_funding_events f WHERE f.obligation_id = prior.id)
        ))
      ))
  ), checked_payments AS MATERIALIZED (
    SELECT booking_id, (public.secure_transaction_reconciliation(booking_id)->>'balanced')::boolean AS balanced
    FROM (SELECT DISTINCT booking_id FROM payable) booking_ids
  ), payment_actions AS (
    SELECT CASE
        WHEN o.pending THEN 'payment_pending'
        WHEN o.due_date < today THEN 'payment_overdue'
        WHEN NOT owner_view AND o.initial THEN 'payment_initial'
        WHEN owner_view THEN 'payment_expected'
        WHEN b.lease_snapshot IS NOT NULL THEN 'payment_monthly'
        ELSE 'payment_installment' END AS kind,
      o.booking_id AS entity_id, o.id AS source_id, b.listing_id, b.title,
      o.due_date, NULL::timestamptz AS appointment_at, o.amount_centavos,
      CASE WHEN o.pending THEN CASE WHEN o.initial THEN 2 ELSE 5 END
        WHEN o.due_date < today THEN 1 WHEN NOT owner_view AND o.initial THEN 2
        WHEN o.due_date = today THEN 3 ELSE 4 END AS priority,
      CASE WHEN o.pending THEN 'pending_checkout' WHEN o.due_date < today THEN 'overdue'
        WHEN o.due_date = today THEN 'today' WHEN NOT owner_view AND o.initial THEN 'blocking'
        ELSE 'scheduled' END AS status,
      CASE WHEN o.due_date > today AND NOT o.pending AND (owner_view OR NOT o.initial)
        THEN 'upcoming' ELSE 'attention' END AS lane,
      NULL::timestamptz AS waiting_since, o.kind AS payment_kind
    FROM payable o JOIN checked_payments checked USING (booking_id) JOIN bookings b ON b.id = o.booking_id
    WHERE checked.balanced AND NOT (owner_view AND o.pending)
      AND (owner_view OR o.pending OR (
        NOT erental_events.marketplace_suspended(b.renter_id)
        AND NOT erental_events.marketplace_suspended(b.owner_id)
      ))
  ), reconciliation_actions AS (
    SELECT 'payment_reconciliation' AS kind, b.id AS entity_id, b.id AS source_id, b.listing_id, b.title,
      NULL::date AS due_date, NULL::timestamptz AS appointment_at, NULL::bigint AS amount_centavos,
      2 AS priority, 'under_review' AS status, 'attention' AS lane, b.updated_at AS waiting_since,
      NULL::text AS payment_kind
    FROM checked_payments checked JOIN bookings b ON b.id = checked.booking_id
    WHERE checked.balanced IS NOT TRUE
  ), booking_actions AS (
    SELECT item.kind, b.id AS entity_id, b.id AS source_id, b.listing_id, b.title, item.due_date,
      NULL::timestamptz AS appointment_at, NULL::bigint AS amount_centavos, item.priority, item.status, item.lane,
      item.waiting_since, NULL::text AS payment_kind
    FROM bookings b
    CROSS JOIN LATERAL (
      VALUES
        (CASE WHEN owner_view AND b.status = 'pending' AND b.renewal_of IS NULL THEN 'application_review' END,
          NULL::date, 5, 'outstanding', 'attention', b.created_at),
        (CASE WHEN owner_view AND b.status = 'pending' AND b.renewal_of IS NOT NULL THEN 'renewal_review' END,
          NULL, 5, 'outstanding', 'attention', b.created_at),
        (CASE WHEN owner_view AND b.status = 'pending' AND b.end_date >= today AND (
          EXISTS (SELECT FROM public.listing_availability_blocks block WHERE block.listing_id = b.listing_id AND block.removed_at IS NULL
            AND daterange(block.start_date, block.end_date, '[]') && b.stay)
          OR EXISTS (SELECT FROM public.bookings confirmed WHERE confirmed.listing_id = b.listing_id
            AND confirmed.owner_id = actor AND confirmed.status = 'accepted' AND confirmed.stay && b.stay)
          ) THEN 'availability_conflict' END,
          NULL, 2, 'blocking', 'attention', b.created_at),
        (CASE WHEN b.status = 'accepted' AND b.unrestricted AND owner_view AND b.agreement_id IS NULL THEN 'agreement_publish' END,
          NULL, 2, 'blocking', 'attention', b.updated_at),
        (CASE WHEN b.status = 'accepted' AND b.unrestricted AND b.agreement_id IS NOT NULL
          AND (NOT b.secure_payment_required OR b.has_contract)
          AND (CASE WHEN owner_view THEN b.owner_accepted_at ELSE b.renter_accepted_at END) IS NULL THEN 'agreement_accept' END,
          NULL, 2, 'blocking', 'attention', b.updated_at),
        (CASE WHEN b.status = 'accepted' AND b.unrestricted AND b.has_contract
          AND b.owner_accepted_at IS NOT NULL AND b.renter_accepted_at IS NOT NULL
          AND EXISTS (SELECT FROM public.profiles p WHERE p.id = actor AND (p.verified_at IS NULL OR p.verified_kind IS NULL))
          THEN 'verification_required' END,
          NULL, 2, 'blocking', 'attention', b.updated_at),
        (CASE WHEN b.status = 'accepted' AND b.unrestricted AND b.handover_status IS NULL
          AND b.start_date > today AND b.start_date <= today + 7
          AND erental_events.secure_handover_funded(b.id) THEN 'handover_scheduled' END,
          b.start_date, 4, 'scheduled', 'upcoming', b.updated_at),
        (CASE WHEN b.status = 'accepted' AND b.unrestricted AND b.start_date <= today AND b.end_date >= today
          AND erental_events.secure_handover_ready(b.id) THEN CASE
            WHEN owner_view AND b.handover_status IS NULL THEN 'handover_prepare'
            WHEN owner_view AND b.handover_status = 'rejected' THEN 'handover_resubmit'
            WHEN owner_view AND b.handover_status = 'pending' AND b.renter_ack_at IS NOT NULL AND b.owner_confirmed_at IS NULL THEN 'handover_confirm'
            WHEN NOT owner_view AND b.handover_status = 'pending' AND b.renter_ack_at IS NULL THEN 'handover_acknowledge'
          END END,
          NULL, 2, 'blocking', 'attention', b.updated_at),
        (CASE WHEN owner_view AND b.status = 'accepted' AND b.unrestricted AND b.start_date > today AND b.start_date <= today + 30
          AND NOT (b.start_date <= today + 7 AND erental_events.secure_handover_funded(b.id)
            AND b.handover_status IS NULL) THEN 'occupancy_upcoming' END,
          b.start_date, 4, 'scheduled', 'upcoming', b.updated_at),
        (CASE WHEN b.status = 'accepted' AND b.unrestricted AND b.handover_status = 'approved'
          AND b.return_id IS NULL AND b.end_date <= today + 7 THEN CASE
            WHEN owner_view AND b.end_date <= today THEN 'return_submit'
            WHEN NOT owner_view THEN 'return_prepare'
          END END,
          b.end_date, CASE WHEN b.end_date < today THEN 1 WHEN b.end_date = today THEN 3 ELSE 4 END,
          CASE WHEN b.end_date < today THEN 'overdue' WHEN b.end_date = today THEN 'today' ELSE 'scheduled' END,
          CASE WHEN b.end_date > today THEN 'upcoming' ELSE 'attention' END, b.updated_at),
        (CASE WHEN NOT owner_view AND b.status = 'accepted' AND b.unrestricted
          AND b.return_id IS NOT NULL AND b.renter_response IS NULL THEN 'return_review' END,
          NULL, 2, 'blocking', 'attention', b.return_submitted_at),
        (CASE WHEN b.status = 'accepted' AND b.dispute_opened_at IS NOT NULL THEN 'dispute_review'
          WHEN b.status = 'accepted' AND b.return_id IS NOT NULL AND b.renter_response = 'dispute' THEN 'return_disputed'
          WHEN b.status = 'accepted' AND b.cancellation_requested_at IS NOT NULL THEN 'cancellation_review'
          WHEN b.status = 'accepted' AND b.hold_requested_at IS NOT NULL THEN 'release_hold' END,
          NULL, CASE WHEN b.dispute_opened_at IS NOT NULL OR b.renter_response = 'dispute' THEN 1 ELSE 2 END,
          'under_review', 'attention', coalesce(b.dispute_opened_at, b.cancellation_requested_at, b.hold_requested_at)),
        (CASE WHEN b.status = 'accepted' AND b.unrestricted AND b.lease_snapshot->>'pricing_version' = 'calendar_month_v1'
          AND b.owner_accepted_at IS NOT NULL AND b.renter_accepted_at IS NOT NULL
          AND b.end_date BETWEEN today AND today + 30
          THEN CASE WHEN NOT owner_view AND (public.lease_renewal_details(b.id)->>'can_request')::boolean
            THEN 'renewal_request' ELSE 'lease_expiration' END END,
          b.end_date, CASE WHEN b.end_date = today THEN 3 ELSE 4 END,
          CASE WHEN b.end_date = today THEN 'today' ELSE 'scheduled' END,
          CASE WHEN b.end_date = today THEN 'attention' ELSE 'upcoming' END, b.updated_at),
        (CASE WHEN b.approved_at >= now() - interval '7 days'
          THEN 'renewal_approved' END,
          NULL, 5, 'completed', 'recent', b.approved_at),
        (CASE WHEN NOT owner_view AND b.status IN ('completed','cancelled') AND b.settled_at >= now() - interval '7 days'
          THEN 'settlement_review' END,
          NULL, 5, 'completed', 'recent', b.settled_at)
    ) item(kind, due_date, priority, status, lane, waiting_since)
    WHERE item.kind IS NOT NULL
  ), viewing_actions AS (
    SELECT item.kind, v.id AS entity_id, v.id AS source_id, v.listing_id, l.title,
      (item.event_at AT TIME ZONE 'Asia/Manila')::date AS due_date, item.event_at AS appointment_at,
      NULL::bigint AS amount_centavos, item.priority, item.status, item.lane,
      v.updated_at AS waiting_since, NULL::text AS payment_kind
    FROM public.viewing_appointments v
    LEFT JOIN public.listings l ON l.id = v.listing_id
    CROSS JOIN LATERAL (
      VALUES
        (CASE WHEN owner_view AND v.status = 'pending' THEN 'viewing_request' END,
          CASE WHEN v.requested_start_at > now() THEN v.requested_start_at END, 5, 'outstanding', 'attention'),
        (CASE WHEN NOT owner_view AND v.status = 'reschedule_proposed' THEN 'viewing_proposal' END,
          CASE WHEN v.proposed_start_at > now() THEN v.proposed_start_at END, 2, 'blocking', 'attention'),
        (CASE WHEN v.status IN ('confirmed','reschedule_proposed') AND v.confirmed_start_at > now()
          AND (v.confirmed_start_at AT TIME ZONE 'Asia/Manila')::date <= today + 30 THEN 'viewing_confirmed' END,
          v.confirmed_start_at, CASE WHEN (v.confirmed_start_at AT TIME ZONE 'Asia/Manila')::date = today THEN 3 ELSE 4 END,
          CASE WHEN (v.confirmed_start_at AT TIME ZONE 'Asia/Manila')::date = today THEN 'today' ELSE 'scheduled' END,
          CASE WHEN (v.confirmed_start_at AT TIME ZONE 'Asia/Manila')::date = today THEN 'attention' ELSE 'upcoming' END),
        (CASE WHEN owner_view AND v.status IN ('confirmed','reschedule_proposed') AND v.confirmed_end_at <= now()
          THEN 'viewing_complete' END, NULL, 5, 'outstanding', 'attention'),
        (CASE WHEN v.status = 'completed' AND v.updated_at >= now() - interval '7 days' THEN 'viewing_completed' END,
          v.confirmed_start_at, 5, 'completed', 'recent')
    ) item(kind, event_at, priority, status, lane)
    WHERE item.kind IS NOT NULL AND p_surface IN ('all', 'overview', 'calendar')
      AND ((owner_view AND v.owner_id = actor) OR (NOT owner_view AND v.renter_id = actor))
      AND (p_listing_id IS NULL OR v.listing_id = p_listing_id)
  ), actions AS (
    SELECT * FROM payment_actions UNION ALL SELECT * FROM reconciliation_actions
    UNION ALL SELECT * FROM booking_actions UNION ALL SELECT * FROM viewing_actions
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY lane ORDER BY priority,
      CASE WHEN lane = 'recent' THEN waiting_since END DESC NULLS LAST,
      coalesce(appointment_at, due_date::timestamp AT TIME ZONE 'Asia/Manila') NULLS LAST,
      waiting_since NULLS LAST, kind, entity_id, source_id) AS sort_order
    FROM actions
    WHERE p_surface IN ('all', 'overview') OR CASE p_surface
      WHEN 'payments' THEN kind LIKE 'payment_%' OR kind IN ('settlement_review','release_hold')
      WHEN 'rentals' THEN kind NOT LIKE 'viewing_%' AND kind <> 'availability_conflict'
      WHEN 'calendar' THEN kind LIKE 'viewing_%' OR kind IN (
        'availability_conflict','handover_scheduled','occupancy_upcoming','lease_expiration','return_submit','return_prepare')
      END
  )
  SELECT jsonb_build_object('role', p_role, 'listing_id', p_listing_id, 'as_of', today,
    'attention', coalesce(jsonb_agg(to_jsonb(ranked) - ARRAY['lane','waiting_since','sort_order'] ORDER BY sort_order)
      FILTER (WHERE lane = 'attention' AND sort_order <= row_limit), '[]'::jsonb),
    'upcoming', coalesce(jsonb_agg(to_jsonb(ranked) - ARRAY['lane','waiting_since','sort_order'] ORDER BY sort_order)
      FILTER (WHERE lane = 'upcoming' AND sort_order <= row_limit), '[]'::jsonb),
    'recent', coalesce(jsonb_agg(to_jsonb(ranked) - ARRAY['lane','waiting_since','sort_order'] ORDER BY sort_order)
      FILTER (WHERE lane = 'recent' AND sort_order <= row_limit), '[]'::jsonb),
    'attention_has_more', coalesce(bool_or(lane = 'attention' AND sort_order > row_limit), false),
    'upcoming_has_more', coalesce(bool_or(lane = 'upcoming' AND sort_order > row_limit), false),
    'recent_has_more', coalesce(bool_or(lane = 'recent' AND sort_order > row_limit), false)
  ) INTO result FROM ranked WHERE sort_order <= row_limit + 1;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.rental_action_center(text, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rental_action_center(text, uuid, text) TO authenticated;

COMMIT;
