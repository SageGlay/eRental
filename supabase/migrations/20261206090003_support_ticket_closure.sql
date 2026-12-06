BEGIN;

CREATE OR REPLACE FUNCTION public.reply_to_support_ticket(p_ticket uuid, p_message uuid, p_body text, p_status text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  ticket public.support_tickets;
  previous public.support_ticket_messages;
  message_text text := btrim(p_body);
  participant_role text;
  next_status text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Ticket unavailable.' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('support:' || actor::text, 0));
  SELECT * INTO ticket FROM public.support_tickets t WHERE t.id = p_ticket
    AND (t.requester_id = actor OR public.is_admin()) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket unavailable.' USING ERRCODE = '42501'; END IF;
  participant_role := CASE WHEN ticket.requester_id = actor THEN 'requester' ELSE 'administrator' END;
  IF participant_role = 'requester' AND p_status IS NOT NULL THEN
    RAISE EXCEPTION 'Status change unavailable.' USING ERRCODE = '42501';
  END IF;
  IF p_message IS NULL OR message_text IS NULL OR char_length(message_text) NOT BETWEEN 1 AND 2000
     OR (participant_role = 'administrator' AND (p_status IS NULL OR p_status NOT IN ('awaiting_customer', 'closed'))) THEN
    RAISE EXCEPTION 'Invalid support response.' USING ERRCODE = '22023';
  END IF;
  next_status := coalesce(p_status, 'awaiting_support');
  SELECT * INTO previous FROM public.support_ticket_messages WHERE id = p_message;
  IF FOUND THEN
    IF previous.ticket_id = ticket.id AND previous.author_id = actor AND previous.author_role = participant_role
       AND previous.body = message_text AND previous.resulting_status = next_status THEN RETURN; END IF;
    RAISE EXCEPTION 'Support response could not be recorded.' USING ERRCODE = '23505';
  END IF;
  IF ticket.status = 'closed' THEN RAISE EXCEPTION 'Ticket is closed.' USING ERRCODE = '22023'; END IF;
  -- The ticket row lock serializes the last ordinary reply and its audited closure.
  -- Only an administrator closing an open ticket can add message 101.
  IF (SELECT count(*) FROM public.support_ticket_messages m WHERE m.ticket_id = ticket.id) >=
     (CASE WHEN participant_role = 'administrator' AND next_status = 'closed' THEN 101 ELSE 100 END) THEN
    RAISE EXCEPTION 'Message limit reached.' USING ERRCODE = '54000';
  END IF;
  IF participant_role = 'requester' AND (
    (SELECT count(*) FROM public.support_ticket_messages m
     WHERE m.author_id = actor AND m.created_at >= clock_timestamp() - interval '24 hours') >= 20
    OR (SELECT count(*) FROM public.support_ticket_messages m
        WHERE m.ticket_id = ticket.id AND m.author_id = actor) >= 20
  ) THEN RAISE EXCEPTION 'Message limit reached.' USING ERRCODE = '54000'; END IF;
  INSERT INTO public.support_ticket_messages(id, ticket_id, author_id, author_role, body, resulting_status)
  VALUES (p_message, ticket.id, actor, participant_role, message_text, next_status);
  UPDATE public.support_tickets SET status = next_status, updated_at = clock_timestamp() WHERE id = ticket.id;
END
$$;

COMMIT;
