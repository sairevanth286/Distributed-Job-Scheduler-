-- The claim is one transaction and one row lock operation. SKIP LOCKED allows
-- many worker processes to poll simultaneously without duplicate execution.
CREATE OR REPLACE FUNCTION claim_next_job(p_worker_id uuid)
RETURNS TABLE (
  job_id uuid,
  execution_id uuid,
  queue_id uuid,
  job_name text,
  task_type text,
  payload jsonb,
  attempt integer,
  max_attempts integer
) AS $$
DECLARE
  v_job jobs%ROWTYPE;
  v_execution_id uuid;
BEGIN
  SELECT j.* INTO v_job
  FROM jobs j
  JOIN queues q ON q.id = j.queue_id
  WHERE j.status IN ('QUEUED', 'SCHEDULED', 'RETRYING')
    AND j.scheduled_for <= now()
    AND q.state = 'ACTIVE'
    AND (
      SELECT count(*) FROM jobs running
      WHERE running.queue_id = q.id
        AND running.status IN ('CLAIMED', 'RUNNING')
    ) < q.concurrency_limit
    AND (
      q.rate_limit_per_minute IS NULL OR (
        SELECT count(*) FROM jobs recent
        WHERE recent.queue_id = q.id
          AND recent.claimed_at > now() - interval '1 minute'
      ) < q.rate_limit_per_minute
    )
    AND NOT EXISTS (
      SELECT 1
      FROM job_dependencies d
      JOIN jobs dependency ON dependency.id = d.depends_on_job_id
      WHERE d.job_id = j.id AND dependency.status <> 'COMPLETED'
    )
  ORDER BY (q.priority + j.priority) DESC, j.scheduled_for ASC, j.created_at ASC
  -- Locking the queue row serializes the brief capacity check per queue, making
  -- the global concurrency and rate limits strict across all worker replicas.
  FOR UPDATE OF j, q SKIP LOCKED
  LIMIT 1;

  IF NOT FOUND THEN RETURN; END IF;

  UPDATE jobs
  SET status = 'CLAIMED',
      worker_id = p_worker_id,
      attempt = v_job.attempt + 1,
      claimed_at = now(),
      error_code = NULL,
      error_message = NULL
  WHERE id = v_job.id;

  INSERT INTO job_executions(job_id, worker_id, attempt, status)
  VALUES(v_job.id, p_worker_id, v_job.attempt + 1, 'CLAIMED')
  RETURNING id INTO v_execution_id;

  RETURN QUERY SELECT
    v_job.id, v_execution_id, v_job.queue_id, v_job.name, v_job.task_type,
    v_job.payload, v_job.attempt + 1, v_job.max_attempts;
END;
$$ LANGUAGE plpgsql;
