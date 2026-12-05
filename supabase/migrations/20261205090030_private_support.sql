BEGIN;

CREATE TABLE public.support_tickets (
  id uuid PRIMARY KEY,
  requester_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  category text NOT NULL CHECK (category IN (
    'account', 'marketplace', 'technical', 'privacy_access', 'privacy_correction', 'privacy_deletion'
  )),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 3 AND 120 AND subject = btrim(subject)),
  status text NOT NULL DEFAULT 'awaiting_support' CHECK (status IN ('awaiting_support', 'awaiting_customer', 'closed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_tickets_requester_idx ON public.support_tickets (requester_id, created_at DESC);
CREATE INDEX support_tickets_queue_idx ON public.support_tickets (status, updated_at DESC, id);
CREATE INDEX support_tickets_recent_idx ON public.support_tickets (updated_at DESC, id);

CREATE TABLE public.support_ticket_messages (
  id uuid PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE RESTRICT,
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  author_role text NOT NULL CHECK (author_role IN ('requester', 'administrator')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000 AND body = btrim(body)),
  resulting_status text NOT NULL CHECK (resulting_status IN ('awaiting_support', 'awaiting_customer', 'closed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_messages_ticket_idx ON public.support_ticket_messages (ticket_id, created_at, id);
CREATE INDEX support_messages_author_idx ON public.support_ticket_messages (author_id, created_at DESC);

ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_ticket_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_tickets, public.support_ticket_messages FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.support_tickets TO authenticated;
GRANT SELECT (id, ticket_id, author_role, body, resulting_status, created_at)
  ON public.support_ticket_messages TO authenticated;
CREATE POLICY support_ticket_read ON public.support_tickets FOR SELECT TO authenticated
  USING (requester_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));
CREATE POLICY support_message_read ON public.support_ticket_messages FOR SELECT TO authenticated
  USING (EXISTS (SELECT FROM public.support_tickets t WHERE t.id = ticket_id));

CREATE FUNCTION public.open_support_ticket(p_id uuid, p_category text, p_subject text, p_body text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  subject_text text := btrim(p_subject);
  message_text text := btrim(p_body);
  previous public.support_tickets;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Sign-in required.' USING ERRCODE = '42501'; END IF;
  IF p_id IS NULL OR p_category IS NULL
     OR p_category NOT IN ('account', 'marketplace', 'technical', 'privacy_access', 'privacy_correction', 'privacy_deletion')
     OR subject_text IS NULL OR char_length(subject_text) NOT BETWEEN 3 AND 120
     OR message_text IS NULL OR char_length(message_text) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Invalid support ticket.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('support:' || actor::text, 0));
  SELECT * INTO previous FROM public.support_tickets WHERE id = p_id;
  IF FOUND THEN
    IF previous.requester_id = actor AND previous.category = p_category AND previous.subject = subject_text
       AND EXISTS (SELECT FROM public.support_ticket_messages m
         WHERE m.id = p_id AND m.ticket_id = p_id AND m.author_id = actor AND m.body = message_text) THEN
      RETURN p_id;
    END IF;
    RAISE EXCEPTION 'Support request could not be recorded.' USING ERRCODE = '23505';
  END IF;
  IF (SELECT count(*) FROM public.support_tickets t
      WHERE t.requester_id = actor AND t.created_at >= clock_timestamp() - interval '24 hours') >= 5 THEN
    RAISE EXCEPTION 'Ticket limit reached.' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.support_tickets(id, requester_id, category, subject)
  VALUES (p_id, actor, p_category, subject_text);
  INSERT INTO public.support_ticket_messages(id, ticket_id, author_id, author_role, body, resulting_status)
  VALUES (p_id, p_id, actor, 'requester', message_text, 'awaiting_support');
  RETURN p_id;
END
$$;

CREATE FUNCTION public.reply_to_support_ticket(p_ticket uuid, p_message uuid, p_body text, p_status text DEFAULT NULL)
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
  IF (SELECT count(*) FROM public.support_ticket_messages m WHERE m.ticket_id = ticket.id) >= 100 THEN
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

REVOKE ALL ON FUNCTION public.open_support_ticket(uuid, text, text, text),
  public.reply_to_support_ticket(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.open_support_ticket(uuid, text, text, text),
  public.reply_to_support_ticket(uuid, uuid, text, text) TO authenticated;

COMMIT;
