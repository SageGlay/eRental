-- Aggregate dry run for an authorized database operator. The seven-day window
-- is a reporting threshold for uncertain uploads, not a retention rule.
BEGIN READ ONLY;
SET LOCAL row_security = off;
SET LOCAL statement_timeout = '30s';

WITH expected(bucket_id) AS (
  VALUES ('verification-documents'), ('rental-agreements'),
    ('secure-handover-photos'), ('secure-return-photos'), ('secure-dispute-photos')
), known_references(bucket_id, object_key) AS (
  SELECT 'verification-documents', document_path FROM public.verification_submissions
  UNION ALL SELECT 'rental-agreements', document_path FROM public.rental_agreements
  UNION ALL SELECT 'secure-handover-photos', photo_path FROM public.secure_handover_evidence
  UNION ALL SELECT 'secure-return-photos', photo_path FROM public.secure_returns
  UNION ALL SELECT 'secure-dispute-photos', photo_path FROM public.secure_dispute_statements
), compared AS (
  SELECT coalesce(o.bucket_id, r.bucket_id) AS bucket_id,
    o.id IS NOT NULL AS stored, r.object_key IS NOT NULL AS referenced,
    coalesce(o.created_at < transaction_timestamp() - interval '7 days', false) AS aged
  FROM (SELECT id, bucket_id, name, created_at FROM storage.objects
        WHERE bucket_id IN (SELECT bucket_id FROM expected)) o
  FULL JOIN (SELECT DISTINCT bucket_id, object_key FROM known_references WHERE object_key IS NOT NULL) r
    ON r.bucket_id = o.bucket_id AND r.object_key = o.name
), totals AS (
  SELECT bucket_id,
    count(*) FILTER (WHERE stored AND referenced) AS linked_objects,
    count(*) FILTER (WHERE stored AND NOT referenced AND NOT aged) AS recent_unreferenced,
    count(*) FILTER (WHERE stored AND NOT referenced AND aged) AS aged_unreferenced,
    count(*) FILTER (WHERE referenced AND NOT stored) AS missing_objects
  FROM compared GROUP BY bucket_id
)
SELECT coalesce(jsonb_agg(jsonb_build_object(
    'bucket', e.bucket_id,
    'configuration', CASE WHEN b.id IS NULL THEN 'missing' WHEN b.public IS FALSE THEN 'private' ELSE 'review' END,
    'linked_objects', coalesce(t.linked_objects, 0),
    'recent_unreferenced', coalesce(t.recent_unreferenced, 0),
    'aged_unreferenced', coalesce(t.aged_unreferenced, 0),
    'missing_objects', coalesce(t.missing_objects, 0)
  ) ORDER BY e.bucket_id), '[]'::jsonb)
FROM expected e
LEFT JOIN storage.buckets b ON b.id = e.bucket_id
LEFT JOIN totals t ON t.bucket_id = e.bucket_id;

COMMIT;
