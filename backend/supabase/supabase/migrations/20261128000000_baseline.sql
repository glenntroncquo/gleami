-- ---------------------------------------------------------------------------
-- Baseline: full snapshot of the live SalonFlow database (kvhinnhnwgvdpzggdnxs)
-- taken 2026-11-28 with `supabase db dump --linked`, replacing the 81 earlier
-- migrations. Those files could not rebuild a database from scratch: the
-- tables they altered were created out-of-band.
--
-- Live already has everything below. It is recorded as applied there through
-- `supabase migration repair`, so this file only ever runs on fresh databases
-- (local `supabase db reset`, branches).
--
-- Webhook triggers and cron jobs carry __INTERNAL_WEBHOOK_SECRET__ and
-- __MARKETPLACE_WEBHOOK_SECRET__ placeholders instead of the real values, as
-- in the original migrations. They also still target the production function
-- URLs; with the placeholder secret those calls are rejected.
--
-- Data-level setup that a schema dump omits (storage buckets and policies,
-- pgflow flow definitions, cron jobs, reference data) and exact privileges
-- are appended at the end.
--
-- The CLI strips comment lines that start in column 0, including a few inside
-- function bodies, so those bodies differ from live by comments only.
-- ---------------------------------------------------------------------------



SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "app_auth";


ALTER SCHEMA "app_auth" OWNER TO "postgres";


CREATE EXTENSION IF NOT EXISTS "pg_cron" WITH SCHEMA "pg_catalog";






CREATE SCHEMA IF NOT EXISTS "marketplace_internal";


ALTER SCHEMA "marketplace_internal" OWNER TO "postgres";


CREATE EXTENSION IF NOT EXISTS "pg_net" WITH SCHEMA "extensions";






CREATE SCHEMA IF NOT EXISTS "pgflow";


ALTER SCHEMA "pgflow" OWNER TO "postgres";


CREATE SCHEMA IF NOT EXISTS "pgflow_telemetry";


ALTER SCHEMA "pgflow_telemetry" OWNER TO "postgres";


CREATE EXTENSION IF NOT EXISTS "pgsodium";






CREATE SCHEMA IF NOT EXISTS "private";


ALTER SCHEMA "private" OWNER TO "postgres";


COMMENT ON SCHEMA "private" IS 'Internal helpers (triggers + Phase 2 authz). Not in API schemas. Do not expose.';



COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE EXTENSION IF NOT EXISTS "btree_gist" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pg_trgm" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgmq";






CREATE EXTENSION IF NOT EXISTS "postgis" WITH SCHEMA "public";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE TYPE "pgflow"."step_task_record" AS (
	"flow_slug" "text",
	"run_id" "uuid",
	"step_slug" "text",
	"input" "jsonb",
	"msg_id" bigint,
	"task_index" integer,
	"flow_input" "jsonb"
);


ALTER TYPE "pgflow"."step_task_record" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "app_auth"."jwt_custom_claims"() RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'app_auth', 'public', 'pg_temp'
    AS $$
  select jsonb_build_object(
    'company_id', (select company_id from staff where user_id = auth.uid())
  );
$$;


ALTER FUNCTION "app_auth"."jwt_custom_claims"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "app_auth"."jwt_custom_claims"("uid" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'app_auth', 'public', 'pg_temp'
    AS $$
  select jsonb_build_object(
    'company_id', (select company_id from staff where id = uid)
  );
$$;


ALTER FUNCTION "app_auth"."jwt_custom_claims"("uid" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."_archive_task_message"("p_run_id" "uuid", "p_step_slug" "text", "p_task_index" integer) RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
  -- operations normalize names themselves.
  SELECT pgmq.archive(
    st.queue_name,
    ARRAY_AGG(st.message_id)
  )
  FROM pgflow.step_tasks st
  WHERE st.run_id = p_run_id
    AND st.step_slug = p_step_slug
    AND st.task_index = p_task_index
    AND st.message_id IS NOT NULL
  GROUP BY st.queue_name
  HAVING COUNT(st.message_id) > 0;
$$;


ALTER FUNCTION "pgflow"."_archive_task_message"("p_run_id" "uuid", "p_step_slug" "text", "p_task_index" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."_assert_step_queue_available"("p_flow_slug" "text", "p_queue_name" "text") RETURNS boolean
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  v_owner_flow_slug text;
  v_listed text[];
begin
  -- A name derived or referenced by another concrete flow is rejected
  select s.flow_slug into v_owner_flow_slug
  from pgflow.steps as s
  where s.queue_name = p_queue_name
    and lower(s.flow_slug) <> lower(p_flow_slug)
  limit 1;

  if v_owner_flow_slug is null then
    select f.flow_slug into v_owner_flow_slug
    from pgflow.flows as f
    where f.queue_mode = 'flow'
      and lower(f.flow_slug) = p_queue_name
      and lower(f.flow_slug) <> lower(p_flow_slug)
    limit 1;
  end if;

  if v_owner_flow_slug is not null then
    raise exception
      'cannot create flow "%": queue "%" is already used by another flow ("%")',
      p_flow_slug, p_queue_name, v_owner_flow_slug
      using detail = 'Generated per-step queue names must belong to exactly one concrete flow.',
      hint = 'Use a different concrete flow slug, or drop the conflicting definition.';
  end if;

  -- Ambiguous normalized matches among listed queues are external damage
  select array_agg(listed.queue_name order by listed.queue_name)
  into v_listed
  from pgmq.list_queues() as listed
  where lower(listed.queue_name) = p_queue_name;

  if v_listed is not null and cardinality(v_listed) > 1 then
    raise exception
      'queue "%" matches multiple listed PGMQ queues (%)',
      p_queue_name, v_listed
      using detail = 'An ambiguous case-insensitive match is external damage.',
      hint = 'Resolve the duplicate queue spellings manually, then retry.';
  end if;

  -- Owned by an existing definition of this exact flow: reuse idempotently.
  -- A verified definition owns every derived route, so its one exact listed
  -- queue is allowed here. An owned route without its listed queue is
  -- external damage: reuse would report the route available while polling
  -- fails, so reject it instead.
  if exists (
    select 1 from pgflow.steps as s
    where s.flow_slug = p_flow_slug and s.queue_name = p_queue_name
  ) then
    if v_listed is null then
      raise exception
        'queue "%" owned by flow "%" is not listed in PGMQ',
        p_queue_name, p_flow_slug
        using detail = 'pgflow never drops an owned queue itself: a manual pgmq.drop_queue, a customized prune_data_older_than, or a restore that skipped the pgmq tables did. Historical task rows still reference message ids from the dropped queue.',
        hint = 'Check why the queue disappeared; if the loss is intended, drop the flow definition and recompile it fresh.';
    end if;

    return false;
  end if;

  if v_listed is not null then
    raise exception
      'cannot create flow "%": queue "%" is already listed in PGMQ and not owned by this flow',
      p_flow_slug, p_queue_name
      using detail = 'A missing definition must not adopt an already listed queue.',
      hint = 'Drop the conflicting queue or use a different concrete flow slug.';
  end if;

  return true;
end;
$$;


ALTER FUNCTION "pgflow"."_assert_step_queue_available"("p_flow_slug" "text", "p_queue_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."_cascade_force_skip_steps"("run_id" "uuid", "step_slug" "text", "skip_reason" "text") RETURNS integer
    LANGUAGE "plpgsql"
    AS $$
DECLARE
  v_flow_slug text;
  v_total_skipped int := 0;
  v_archived_queues int;
BEGIN
  -- Get flow_slug for this run
  SELECT r.flow_slug INTO v_flow_slug
  FROM pgflow.runs r
  WHERE r.run_id = _cascade_force_skip_steps.run_id;

  IF v_flow_slug IS NULL THEN
    RAISE EXCEPTION 'Run not found: %', _cascade_force_skip_steps.run_id;
  END IF;

  -- ==========================================
  -- SKIP STEPS IN TOPOLOGICAL ORDER
  -- ==========================================
  -- Use recursive CTE to find all downstream dependents,
  -- then skip them in topological order (by step_index)
  WITH RECURSIVE
  -- ---------- Find all downstream steps ----------
  downstream_steps AS (
    -- Base case: the trigger step
    SELECT
      s.flow_slug,
      s.step_slug,
      s.step_index,
      _cascade_force_skip_steps.skip_reason AS reason  -- Original reason for trigger step
    FROM pgflow.steps s
    WHERE s.flow_slug = v_flow_slug
      AND s.step_slug = _cascade_force_skip_steps.step_slug

    UNION ALL

    -- Recursive case: steps that depend on already-found steps
    SELECT
      s.flow_slug,
      s.step_slug,
      s.step_index,
      'dependency_skipped'::text AS reason  -- Downstream steps get this reason
    FROM pgflow.steps s
    JOIN pgflow.deps d ON d.flow_slug = s.flow_slug AND d.step_slug = s.step_slug
    JOIN downstream_steps ds ON ds.flow_slug = d.flow_slug AND ds.step_slug = d.dep_slug
  ),
  -- ---------- Deduplicate and order by step_index ----------
  steps_to_skip AS (
    SELECT DISTINCT ON (ds.step_slug)
      ds.flow_slug,
      ds.step_slug,
      ds.step_index,
      ds.reason
    FROM downstream_steps ds
    ORDER BY ds.step_slug, ds.step_index  -- Keep first occurrence (trigger step has original reason)
  ),
  -- ---------- Skip the steps ----------
  skipped AS (
    UPDATE pgflow.step_states ss
    SET status = 'skipped',
        skip_reason = sts.reason,
        skipped_at = now(),
        remaining_tasks = NULL  -- Clear remaining_tasks for skipped steps
    FROM steps_to_skip sts
    WHERE ss.run_id = _cascade_force_skip_steps.run_id
      AND ss.step_slug = sts.step_slug
      AND ss.status IN ('created', 'started')  -- Only skip non-terminal steps
    RETURNING
      ss.*,
      -- Broadcast step:skipped event
      realtime.send(
        jsonb_build_object(
          'event_type', 'step:skipped',
          'run_id', ss.run_id,
          'flow_slug', ss.flow_slug,
          'step_slug', ss.step_slug,
          'status', 'skipped',
          'skip_reason', ss.skip_reason,
          'skipped_at', ss.skipped_at
        ),
        concat('step:', ss.step_slug, ':skipped'),
        concat('pgflow:run:', ss.run_id),
        false
      ) as _broadcast_result
  ),
  -- ---------- Terminalize active tasks of newly skipped steps ----------
  skipped_tasks AS (
    UPDATE pgflow.step_tasks AS task
    SET status = 'skipped'
    WHERE task.run_id = _cascade_force_skip_steps.run_id
      AND task.step_slug IN (
        SELECT skipped_step.step_slug
        FROM skipped AS skipped_step
      )
      AND task.status IN ('queued', 'started')
    RETURNING task.message_id, task.queue_name
  ),
  -- ---------- Archive queued/started task messages for skipped steps ----------
  -- Batched per stored queue route (#650)
  archived_messages AS (
    SELECT pgmq.archive(
      task.queue_name,
      ARRAY_AGG(task.message_id)
    ) as result
    FROM skipped_tasks AS task
    WHERE task.message_id IS NOT NULL
    GROUP BY task.queue_name
    HAVING COUNT(task.message_id) > 0
  ),
  -- ---------- Update run counters ----------
  run_updates AS (
    UPDATE pgflow.runs r
    SET remaining_steps = r.remaining_steps - skipped_count.count
    FROM (SELECT COUNT(*) AS count FROM skipped) skipped_count
    WHERE r.run_id = _cascade_force_skip_steps.run_id
      AND skipped_count.count > 0
  )
  -- Consume every archived_messages row (COUNT(*)) in the same statement:
  -- SELECT INTO stops after its first row, and a direct LEFT JOIN of the
  -- CTE would leave every later queue's pgmq.archive group unevaluated, so
  -- its messages would recur indefinitely. The counted column lands in
  -- v_archived_queues the same way the other terminal cleanup functions
  -- force their archive CTE to run.
  SELECT skipped_count.count, archived_count.count
  INTO v_total_skipped, v_archived_queues
  FROM (SELECT COUNT(*) AS count FROM skipped) skipped_count
  LEFT JOIN (SELECT COUNT(*) AS count FROM archived_messages) archived_count ON true;

  RETURN v_total_skipped;
END;
$$;


ALTER FUNCTION "pgflow"."_cascade_force_skip_steps"("run_id" "uuid", "step_slug" "text", "skip_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."_compare_flow_shapes"("p_local" "jsonb", "p_db" "jsonb") RETURNS "text"[]
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO ''
    AS $_$
DECLARE
  v_differences text[] := '{}';
  v_local_steps jsonb;
  v_db_steps jsonb;
  v_local_count int;
  v_db_count int;
  v_max_count int;
  v_idx int;
  v_local_step jsonb;
  v_db_step jsonb;
  v_local_deps text;
  v_db_deps text;
BEGIN
  v_local_steps := p_local->'steps';
  v_db_steps := p_db->'steps';
  v_local_count := jsonb_array_length(COALESCE(v_local_steps, '[]'::jsonb));
  v_db_count := jsonb_array_length(COALESCE(v_db_steps, '[]'::jsonb));

  -- Compare step counts
  IF v_local_count != v_db_count THEN
    v_differences := array_append(
      v_differences,
      format('Step count differs: %s vs %s', v_local_count, v_db_count)
    );
  END IF;

  -- Compare steps by index
  v_max_count := GREATEST(v_local_count, v_db_count);

  FOR v_idx IN 0..(v_max_count - 1) LOOP
    v_local_step := v_local_steps->v_idx;
    v_db_step := v_db_steps->v_idx;

    IF v_local_step IS NULL THEN
      v_differences := array_append(
        v_differences,
        format(
          $$Step at index %s: missing in first shape (second has '%s')$$,
          v_idx,
          v_db_step->>'slug'
        )
      );
    ELSIF v_db_step IS NULL THEN
      v_differences := array_append(
        v_differences,
        format(
          $$Step at index %s: missing in second shape (first has '%s')$$,
          v_idx,
          v_local_step->>'slug'
        )
      );
    ELSE
      -- Compare slug
      IF v_local_step->>'slug' != v_db_step->>'slug' THEN
        v_differences := array_append(
          v_differences,
          format(
            $$Step at index %s: slug differs '%s' vs '%s'$$,
            v_idx,
            v_local_step->>'slug',
            v_db_step->>'slug'
          )
        );
      END IF;

      -- Compare step type
      IF v_local_step->>'stepType' != v_db_step->>'stepType' THEN
        v_differences := array_append(
          v_differences,
          format(
            $$Step at index %s: type differs '%s' vs '%s'$$,
            v_idx,
            v_local_step->>'stepType',
            v_db_step->>'stepType'
          )
        );
      END IF;

      -- Compare dependencies (convert arrays to comma-separated strings)
      SELECT string_agg(dep, ', ' ORDER BY dep)
      INTO v_local_deps
      FROM jsonb_array_elements_text(COALESCE(v_local_step->'dependencies', '[]'::jsonb)) AS dep;

      SELECT string_agg(dep, ', ' ORDER BY dep)
      INTO v_db_deps
      FROM jsonb_array_elements_text(COALESCE(v_db_step->'dependencies', '[]'::jsonb)) AS dep;

      IF COALESCE(v_local_deps, '') != COALESCE(v_db_deps, '') THEN
        v_differences := array_append(
          v_differences,
          format(
            $$Step at index %s: dependencies differ [%s] vs [%s]$$,
            v_idx,
            COALESCE(v_local_deps, ''),
            COALESCE(v_db_deps, '')
          )
        );
      END IF;

      -- Compare whenUnmet (structural - affects DAG execution semantics)
      IF v_local_step->>'whenUnmet' != v_db_step->>'whenUnmet' THEN
        v_differences := array_append(
          v_differences,
          format(
            $$Step at index %s: whenUnmet differs '%s' vs '%s'$$,
            v_idx,
            v_local_step->>'whenUnmet',
            v_db_step->>'whenUnmet'
          )
        );
      END IF;

      -- Compare whenExhausted (structural - affects DAG execution semantics)
      IF v_local_step->>'whenExhausted' != v_db_step->>'whenExhausted' THEN
        v_differences := array_append(
          v_differences,
          format(
            $$Step at index %s: whenExhausted differs '%s' vs '%s'$$,
            v_idx,
            v_local_step->>'whenExhausted',
            v_db_step->>'whenExhausted'
          )
        );
      END IF;

      -- Compare requiredInputPattern (structural - affects DAG execution semantics)
      -- Uses -> (jsonb) not ->> (text) to properly compare wrapper objects
      IF v_local_step->'requiredInputPattern' IS DISTINCT FROM v_db_step->'requiredInputPattern' THEN
        v_differences := array_append(
          v_differences,
          format(
            $$Step at index %s: requiredInputPattern differs '%s' vs '%s'$$,
            v_idx,
            v_local_step->'requiredInputPattern',
            v_db_step->'requiredInputPattern'
          )
        );
      END IF;

      -- Compare forbiddenInputPattern (structural - affects DAG execution semantics)
      -- Uses -> (jsonb) not ->> (text) to properly compare wrapper objects
      IF v_local_step->'forbiddenInputPattern' IS DISTINCT FROM v_db_step->'forbiddenInputPattern' THEN
        v_differences := array_append(
          v_differences,
          format(
            $$Step at index %s: forbiddenInputPattern differs '%s' vs '%s'$$,
            v_idx,
            v_local_step->'forbiddenInputPattern',
            v_db_step->'forbiddenInputPattern'
          )
        );
      END IF;
    END IF;
  END LOOP;

  RETURN v_differences;
END;
$_$;


ALTER FUNCTION "pgflow"."_compare_flow_shapes"("p_local" "jsonb", "p_db" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."_create_flow_from_shape"("p_flow_slug" "text", "p_shape" "jsonb", "p_queue_mode" "text" DEFAULT 'flow'::"text") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  v_step jsonb;
  v_step_index int;
  v_deps text[];
  v_flow_options jsonb;
  v_step_options jsonb;
  v_queue_mode text := coalesce(p_queue_mode, 'flow');
  v_routes jsonb;
  v_route jsonb;
  v_queue_name text;
  v_missing text[] := '{}';
BEGIN
  -- Serialize on the same normalized flow identity as ensure_flow_compiled
  -- (#651) so a direct internal call cannot race a concurrent compiler; the
  -- lock re-enters freely when ensure_flow_compiled already holds it. Taken
  -- before the derivation and preflight touch any table or queue.
  PERFORM pg_advisory_xact_lock(1, hashtext(lower(p_flow_slug)));

  -- Derive the complete authoritative route map unconditionally (#651):
  -- startup compilation is authoritative, and every generated name is
  -- resolved, validated through pgmq.validate_queue_name(), and checked for
  -- duplicates here, before anything below can mutate.
  v_routes := pgflow._derive_queue_routes(p_flow_slug, p_shape, v_queue_mode);

  -- Step-mode preflight: complete validation before any PGMQ or definition
  -- mutation, through the one shared helper (_assert_step_queue_available)
  -- that startup verification also uses (#651). Rejects cross-flow
  -- references, unowned listed queues, and ambiguous normalized matches;
  -- an existing definition of this exact flow may reuse its generated
  -- queues idempotently. The helper returns whether the caller must still
  -- create the queue.
  IF v_queue_mode = 'step' THEN
    FOR v_route IN SELECT * FROM jsonb_array_elements(v_routes)
    LOOP
      v_queue_name := v_route->>'queueName';

      IF pgflow._assert_step_queue_available(p_flow_slug, v_queue_name) THEN
        -- Queue creation itself is deferred to the creation phase below so
        -- a later route's preflight failure leaves no partial queue set
        -- (#651).
        v_missing := v_missing || v_queue_name;
      END IF;
    END LOOP;
  END IF;

  -- Creation phase: every queue operation and definition write happens only
  -- after the complete preflight above (#651).
  v_flow_options := p_shape->'options';

  IF v_queue_mode = 'step' THEN
    -- Provision exactly the complete generated step-queue set; no unused
    -- default flow queue is created (#651).
    PERFORM pgmq.create(missing.queue_name)
    FROM unnest(v_missing) AS missing(queue_name);

    -- Step mode is provisioned only here: the definition is written
    -- directly with the derived route map because the public
    -- create_flow()/add_step() path stays flow-only.
    INSERT INTO pgflow.flows (flow_slug, opt_max_attempts, opt_base_delay, opt_timeout, queue_mode)
    VALUES (
      p_flow_slug,
      coalesce((v_flow_options->>'maxAttempts')::int, 3),
      coalesce((v_flow_options->>'baseDelay')::int, 5),
      coalesce((v_flow_options->>'timeout')::int, 60),
      'step'
    )
    ON CONFLICT ON CONSTRAINT flows_pkey
    DO UPDATE
    SET flow_slug = pgflow.flows.flow_slug; -- Dummy update: keep persisted mode

    FOR v_step, v_step_index IN
      SELECT t.step, t.ord
      FROM jsonb_array_elements(p_shape->'steps') WITH ORDINALITY AS t(step, ord)
    LOOP
      SELECT COALESCE(array_agg(dep), '{}')
      INTO v_deps
      FROM jsonb_array_elements_text(COALESCE(v_step->'dependencies', '[]'::jsonb)) AS dep;

      -- Same map-step constraint the public add_step() path enforces
      IF COALESCE(v_step->>'stepType', 'single') = 'map'
        AND COALESCE(array_length(v_deps, 1), 0) > 1 THEN
        RAISE EXCEPTION 'Map step "%" can have at most one dependency, but % were provided: %',
          v_step->>'slug',
          COALESCE(array_length(v_deps, 1), 0),
          array_to_string(v_deps, ', ');
      END IF;

      -- Extract step options (may be null)
      v_step_options := v_step->'options';

      -- The route comes from the derived map by shape ordinality, never
      -- from caller input (#651).
      v_queue_name := v_routes->(v_step_index - 1)->>'queueName';

      INSERT INTO pgflow.steps (
        flow_slug, step_slug, queue_name, step_type, step_index, deps_count,
        opt_max_attempts, opt_base_delay, opt_timeout, opt_start_delay,
        required_input_pattern, forbidden_input_pattern, when_unmet, when_exhausted
      )
      VALUES (
        p_flow_slug,
        v_step->>'slug',
        v_queue_name,
        COALESCE(v_step->>'stepType', 'single'),
        v_step_index - 1,
        COALESCE(array_length(v_deps, 1), 0),
        (v_step_options->>'maxAttempts')::int,
        (v_step_options->>'baseDelay')::int,
        (v_step_options->>'timeout')::int,
        (v_step_options->>'startDelay')::int,
        CASE
          WHEN (v_step->'requiredInputPattern'->>'defined')::boolean
          THEN v_step->'requiredInputPattern'->'value'
          ELSE NULL
        END,
        CASE
          WHEN (v_step->'forbiddenInputPattern'->>'defined')::boolean
          THEN v_step->'forbiddenInputPattern'->'value'
          ELSE NULL
        END,
        COALESCE(v_step->>'whenUnmet', 'skip'),
        COALESCE(v_step->>'whenExhausted', 'fail')
      );

      INSERT INTO pgflow.deps (flow_slug, dep_slug, step_slug)
      SELECT p_flow_slug, d.dep_slug, v_step->>'slug'
      FROM unnest(v_deps) AS d(dep_slug)
      WHERE array_length(v_deps, 1) > 0
      ON CONFLICT ON CONSTRAINT deps_pkey DO NOTHING;
    END LOOP;
  ELSE
    -- Flow mode keeps the public path: create_flow() provisions the default
    -- queue (including for an empty flow) and add_step() persists each step
    -- with its lower(flow_slug) route.
    PERFORM pgflow.create_flow(
      p_flow_slug,
      (v_flow_options->>'maxAttempts')::int,
      (v_flow_options->>'baseDelay')::int,
      (v_flow_options->>'timeout')::int
    );

    FOR v_step IN SELECT * FROM jsonb_array_elements(p_shape->'steps')
    LOOP
      SELECT COALESCE(array_agg(dep), '{}')
      INTO v_deps
      FROM jsonb_array_elements_text(COALESCE(v_step->'dependencies', '[]'::jsonb)) AS dep;

      v_step_options := v_step->'options';

      PERFORM pgflow.add_step(
        flow_slug => p_flow_slug,
        step_slug => v_step->>'slug',
        deps_slugs => v_deps,
        max_attempts => (v_step_options->>'maxAttempts')::int,
        base_delay => (v_step_options->>'baseDelay')::int,
        timeout => (v_step_options->>'timeout')::int,
        start_delay => (v_step_options->>'startDelay')::int,
        step_type => v_step->>'stepType',
        when_unmet => COALESCE(v_step->>'whenUnmet', 'skip'),
        when_exhausted => COALESCE(v_step->>'whenExhausted', 'fail'),
        required_input_pattern => CASE
          WHEN (v_step->'requiredInputPattern'->>'defined')::boolean
          THEN v_step->'requiredInputPattern'->'value'
          ELSE NULL
        END,
        forbidden_input_pattern => CASE
          WHEN (v_step->'forbiddenInputPattern'->>'defined')::boolean
          THEN v_step->'forbiddenInputPattern'->'value'
          ELSE NULL
        END
      );
    END LOOP;
  END IF;
END;
$$;


ALTER FUNCTION "pgflow"."_create_flow_from_shape"("p_flow_slug" "text", "p_shape" "jsonb", "p_queue_mode" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."_derive_queue_routes"("p_flow_slug" "text", "p_shape" "jsonb", "p_queue_mode" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  v_step jsonb;
  v_step_slug text;
  v_step_index int;
  v_queue_name text;
  v_routes jsonb := '[]'::jsonb;
  v_seen_normalized_steps text[] := '{}';
  v_seen_step_slugs text[] := '{}';
  v_seen_queues text[] := '{}';
  v_seen_queue_steps text[] := '{}';
begin
  if p_queue_mode not in ('flow', 'step') then
    raise exception 'Unknown queue mode "%".', p_queue_mode
      using hint = 'Queue mode must be ''flow'' or ''step''.';
  end if;

  if p_queue_mode = 'step' and jsonb_array_length(coalesce(p_shape->'steps', '[]'::jsonb)) = 0 then
    raise exception
      'Flow "%" cannot use per-step queues: it has no steps.',
      p_flow_slug
      using detail = 'Per-step queue mode requires at least one step.',
      hint = 'Add a step or keep the flow on the default single queue.';
  end if;

  -- Validate the concrete flow slug and every step slug before route
  -- resolution, collision checks, or PGMQ work: an invalid slug is a
  -- definition error that outranks every queue concern, so a shape with
  -- both problems reports the slug, not the queue.
  if not pgflow.is_valid_slug(p_flow_slug) then
    raise exception
      'Flow slug "%" is not valid.',
      p_flow_slug
      using detail = 'Slugs are 1-128 characters of letters, digits, and single underscores, must start with a letter, cannot end with an underscore, cannot contain ''__'', and cannot be the reserved word ''run''.',
      hint = 'Fix the flow slug in the flow definition.';
  end if;

  for v_step in select * from jsonb_array_elements(coalesce(p_shape->'steps', '[]'::jsonb))
  loop
    v_step_slug := v_step->>'slug';

    if not pgflow.is_valid_slug(v_step_slug) then
      raise exception
        'Step slug "%" in flow "%" is not valid.',
        v_step_slug, p_flow_slug
        using detail = 'Slugs are 1-128 characters of letters, digits, and single underscores, must start with a letter, cannot end with an underscore, cannot contain ''__'', and cannot be the reserved word ''run''.',
        hint = 'Fix the step slug in the flow definition.';
    end if;
  end loop;

  for v_step in select * from jsonb_array_elements(coalesce(p_shape->'steps', '[]'::jsonb))
  loop
    v_step_slug := v_step->>'slug';
    v_step_index := jsonb_array_length(v_routes);

    -- Validate normalized step identity before route resolution. Long
    -- case-only variants can resolve to distinct index fallbacks, so route
    -- collisions alone cannot detect this invalid definition.
    if lower(v_step_slug) = any(v_seen_normalized_steps) then
      raise exception
        'Steps "%" and "%" in flow "%" conflict case-insensitively.',
        v_seen_step_slugs[array_position(v_seen_normalized_steps, lower(v_step_slug))],
        v_step_slug,
        p_flow_slug
        using detail = 'Step slugs must be unique case-insensitively.',
        hint = 'Rename one of the colliding steps.';
    end if;
    v_seen_normalized_steps := v_seen_normalized_steps || lower(v_step_slug);
    v_seen_step_slugs := v_seen_step_slugs || v_step_slug;

    if p_queue_mode = 'step' then
      v_queue_name := pgflow._resolve_step_queue_name(p_flow_slug, v_step_slug, v_step_index);
      perform pgmq.validate_queue_name(v_queue_name);
    else
      v_queue_name := lower(p_flow_slug);
    end if;

    if p_queue_mode = 'step' and v_queue_name = any(v_seen_queues) then
      raise exception
        'Steps "%" and "%" in flow "%" both resolve to queue "%".',
        v_seen_queue_steps[array_position(v_seen_queues, v_queue_name)], v_step_slug, p_flow_slug, v_queue_name
        using detail = 'Generated queue names must be unique per flow.',
        hint = 'Step slugs must be unique case-insensitively; rename one of the colliding steps.';
    end if;

    v_seen_queues := v_seen_queues || v_queue_name;
    v_seen_queue_steps := v_seen_queue_steps || v_step_slug;
    v_routes := v_routes || jsonb_build_object('stepSlug', v_step_slug, 'queueName', v_queue_name);
  end loop;

  return v_routes;
end;
$$;


ALTER FUNCTION "pgflow"."_derive_queue_routes"("p_flow_slug" "text", "p_shape" "jsonb", "p_queue_mode" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."_get_flow_shape"("p_flow_slug" "text") RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
SELECT jsonb_build_object(
    'steps',
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'slug', step.step_slug,
          'stepType', step.step_type,
          'dependencies', COALESCE(
            (
              SELECT jsonb_agg(dep.dep_slug ORDER BY dep.dep_slug)
              FROM pgflow.deps AS dep
              WHERE dep.flow_slug = step.flow_slug
                AND dep.step_slug = step.step_slug
            ),
            '[]'::jsonb
          ),
          'whenUnmet', step.when_unmet,
          'whenExhausted', step.when_exhausted,
          'requiredInputPattern', CASE
            WHEN step.required_input_pattern IS NULL
            THEN '{"defined": false}'::jsonb
            ELSE jsonb_build_object('defined', true, 'value', step.required_input_pattern)
          END,
          'forbiddenInputPattern', CASE
            WHEN step.forbidden_input_pattern IS NULL
            THEN '{"defined": false}'::jsonb
            ELSE jsonb_build_object('defined', true, 'value', step.forbidden_input_pattern)
          END
        )
        ORDER BY step.step_index
      ),
      '[]'::jsonb
    )
  )
  FROM pgflow.steps AS step
  WHERE step.flow_slug = p_flow_slug;
$$;


ALTER FUNCTION "pgflow"."_get_flow_shape"("p_flow_slug" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."_listed_queue_name"("p_queue_name" "text") RETURNS "text"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO ''
    AS $$
declare
  v_matches text[];
begin
  -- Resolve every listed spelling of the normalized name before preferring
  -- any single match: an ambiguous pair is rejected even when one spelling
  -- is the exact requested name (#650).
  select array_agg(listed.queue_name order by listed.queue_name)
  into v_matches
  from pgmq.list_queues() as listed
  where lower(listed.queue_name) = lower(p_queue_name);

  if v_matches is null then
    -- Not listed: pass through; PGMQ reports its own error (or no-ops)
    return p_queue_name;
  elsif cardinality(v_matches) > 1 then
    raise exception
      'queue name "%" is ambiguous: it matches listed queues %',
      p_queue_name, v_matches
      using errcode = 'ambiguous_alias';
  else
    return v_matches[1];
  end if;
end;
$$;


ALTER FUNCTION "pgflow"."_listed_queue_name"("p_queue_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."_resolve_step_queue_name"("p_flow_slug" "text", "p_step_slug" "text", "p_step_index" integer) RETURNS "text"
    LANGUAGE "plpgsql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
declare
  v_readable text := lower(p_flow_slug || '__' || p_step_slug);
  v_fallback text := lower(p_flow_slug || '__' || p_step_index);
  v_shortest text := lower(p_flow_slug || '__0');
begin
  if length(v_readable) <= 47 then
    return v_readable;
  end if;

  if length(v_shortest) > 47 then
    -- The flow slug cannot fit even the shortest possible index suffix.
    raise exception
      'Flow "%" cannot use per-step queues.',
      p_flow_slug
      using detail = format(
        'The shortest required queue "%s" is %s characters; PGMQ allows at most 47.',
        v_shortest, length(v_shortest)
      ),
      hint = 'Shorten the concrete flow slug or use the default single queue.';
  end if;

  if length(v_fallback) <= 47 then
    return v_fallback;
  end if;

  raise exception
    'Cannot derive a queue for step "%" at index % in flow "%".',
    p_step_slug, p_step_index, p_flow_slug
    using detail = format(
      'The readable name is %s characters and the index fallback is %s; PGMQ allows at most 47.',
      length(v_readable), length(v_fallback)
    ),
    hint = 'Shorten the concrete flow slug, shorten the step slug enough for the readable name, or use the default single queue.';
end;
$$;


ALTER FUNCTION "pgflow"."_resolve_step_queue_name"("p_flow_slug" "text", "p_step_slug" "text", "p_step_index" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."is_valid_queue_name"("queue_name" "text") RETURNS boolean
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  -- requires the canonical lowercase spelling pgflow stores (#650).
  select
    queue_name is not null
    and queue_name <> ''
    and length(queue_name) <= 47
    and queue_name = lower(queue_name)
$$;


ALTER FUNCTION "pgflow"."is_valid_queue_name"("queue_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."is_valid_slug"("slug" "text") RETURNS boolean
    LANGUAGE "plpgsql" IMMUTABLE
    SET "search_path" TO ''
    AS $_$
begin
    return
      slug is not null
      and slug <> ''
      and length(slug) <= 128
      and slug ~ '^[a-zA-Z_][a-zA-Z0-9_]*$'
      and slug NOT IN ('run') -- reserved words
      -- #651: '__' is reserved for pgflow-generated queue names and
      -- boundary underscores are rejected for flows and steps alike
      and left(slug, 1) ~ '[a-zA-Z]'
      and right(slug, 1) ~ '[a-zA-Z0-9]'
      and position('__' in slug) = 0;
end;
$_$;


ALTER FUNCTION "pgflow"."is_valid_slug"("slug" "text") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "pgflow"."steps" (
    "flow_slug" "text" NOT NULL,
    "step_slug" "text" NOT NULL,
    "step_type" "text" DEFAULT 'single'::"text" NOT NULL,
    "step_index" integer DEFAULT 0 NOT NULL,
    "deps_count" integer DEFAULT 0 NOT NULL,
    "opt_max_attempts" integer,
    "opt_base_delay" integer,
    "opt_timeout" integer,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "opt_start_delay" integer,
    "required_input_pattern" "jsonb",
    "forbidden_input_pattern" "jsonb",
    "when_unmet" "text" DEFAULT 'skip'::"text" NOT NULL,
    "when_exhausted" "text" DEFAULT 'fail'::"text" NOT NULL,
    "queue_name" "text" NOT NULL,
    CONSTRAINT "forbidden_input_pattern_is_object" CHECK ((("forbidden_input_pattern" IS NULL) OR ("jsonb_typeof"("forbidden_input_pattern") = 'object'::"text"))),
    CONSTRAINT "opt_base_delay_is_nonnegative" CHECK ((("opt_base_delay" IS NULL) OR ("opt_base_delay" >= 0))),
    CONSTRAINT "opt_max_attempts_is_nonnegative" CHECK ((("opt_max_attempts" IS NULL) OR ("opt_max_attempts" >= 0))),
    CONSTRAINT "opt_start_delay_is_nonnegative" CHECK ((("opt_start_delay" IS NULL) OR ("opt_start_delay" >= 0))),
    CONSTRAINT "opt_timeout_is_positive" CHECK ((("opt_timeout" IS NULL) OR ("opt_timeout" > 0))),
    CONSTRAINT "queue_name_is_valid" CHECK ("pgflow"."is_valid_queue_name"("queue_name")),
    CONSTRAINT "required_input_pattern_is_object" CHECK ((("required_input_pattern" IS NULL) OR ("jsonb_typeof"("required_input_pattern") = 'object'::"text"))),
    CONSTRAINT "steps_deps_count_check" CHECK (("deps_count" >= 0)),
    CONSTRAINT "steps_step_slug_check" CHECK ("pgflow"."is_valid_slug"("step_slug")),
    CONSTRAINT "steps_step_type_check" CHECK (("step_type" = ANY (ARRAY['single'::"text", 'map'::"text"]))),
    CONSTRAINT "when_exhausted_is_valid" CHECK (("when_exhausted" = ANY (ARRAY['fail'::"text", 'skip'::"text", 'skip-cascade'::"text"]))),
    CONSTRAINT "when_unmet_is_valid" CHECK (("when_unmet" = ANY (ARRAY['fail'::"text", 'skip'::"text", 'skip-cascade'::"text"])))
);


ALTER TABLE "pgflow"."steps" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."add_step"("flow_slug" "text", "step_slug" "text", "deps_slugs" "text"[] DEFAULT '{}'::"text"[], "max_attempts" integer DEFAULT NULL::integer, "base_delay" integer DEFAULT NULL::integer, "timeout" integer DEFAULT NULL::integer, "start_delay" integer DEFAULT NULL::integer, "step_type" "text" DEFAULT 'single'::"text", "required_input_pattern" "jsonb" DEFAULT NULL::"jsonb", "forbidden_input_pattern" "jsonb" DEFAULT NULL::"jsonb", "when_unmet" "text" DEFAULT 'skip'::"text", "when_exhausted" "text" DEFAULT 'fail'::"text") RETURNS "pgflow"."steps"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  result_step pgflow.steps;
  next_idx int;
BEGIN
  -- Serialize with ensure_flow_compiled and every other definition writer on
  -- the same normalized flow identity (#651): the max(step_index)+1 read and
  -- the insert below must not interleave with a concurrent compilation of
  -- the same flow. Re-entrant under ensure_flow_compiled's lock; taken
  -- before any table access.
  PERFORM pg_advisory_xact_lock(1, hashtext(lower(add_step.flow_slug)));

  -- Validate map step constraints
  -- Map steps can have either:
  --   0 dependencies (root map - maps over flow input array)
  --   1 dependency (dependent map - maps over dependency output array)
  IF COALESCE(add_step.step_type, 'single') = 'map' AND COALESCE(array_length(add_step.deps_slugs, 1), 0) > 1 THEN
    RAISE EXCEPTION 'Map step "%" can have at most one dependency, but % were provided: %',
      add_step.step_slug,
      COALESCE(array_length(add_step.deps_slugs, 1), 0),
      array_to_string(add_step.deps_slugs, ', ');
  END IF;

  -- Get next step index
  SELECT COALESCE(MAX(s.step_index) + 1, 0) INTO next_idx
  FROM pgflow.steps s
  WHERE s.flow_slug = add_step.flow_slug;

  -- add_step stays flow-only (#651): a step-mode definition is provisioned
  -- exclusively by the complete-route compilation path. An incremental
  -- add_step on a step-mode flow would bypass complete-route preflight and
  -- persist a route to a queue compilation never created, so it is rejected;
  -- recompile the complete definition instead. Repeated add_step calls on a
  -- flow-mode flow never reset a persisted route: it stays lower(flow_slug).
  IF EXISTS (
    SELECT 1
    FROM pgflow.flows AS f
    WHERE f.flow_slug = add_step.flow_slug
      AND f.queue_mode = 'step'
  ) THEN
    RAISE EXCEPTION
      'Flow "%" uses per-step queues: steps cannot be added incrementally.',
      add_step.flow_slug
      USING detail = 'A step-mode definition is provisioned only by complete compilation.',
      hint = 'Recompile the complete flow definition with every step instead.';
  END IF;

  -- Create the step. queue_name records the step's resolved default route:
  -- lower(flow_slug) for this stage (#650).
  INSERT INTO pgflow.steps (
    flow_slug, step_slug, queue_name, step_type, step_index, deps_count,
    opt_max_attempts, opt_base_delay, opt_timeout, opt_start_delay,
    required_input_pattern, forbidden_input_pattern, when_unmet, when_exhausted
  )
  VALUES (
    add_step.flow_slug,
    add_step.step_slug,
    lower(add_step.flow_slug),
    COALESCE(add_step.step_type, 'single'),
    next_idx,
    COALESCE(array_length(add_step.deps_slugs, 1), 0),
    add_step.max_attempts,
    add_step.base_delay,
    add_step.timeout,
    add_step.start_delay,
    add_step.required_input_pattern,
    add_step.forbidden_input_pattern,
    add_step.when_unmet,
    add_step.when_exhausted
  )
  ON CONFLICT ON CONSTRAINT steps_pkey
  DO UPDATE SET
    step_slug = EXCLUDED.step_slug
  RETURNING * INTO result_step;

  -- Insert dependencies
  INSERT INTO pgflow.deps (flow_slug, dep_slug, step_slug)
  SELECT add_step.flow_slug, d.dep_slug, add_step.step_slug
  FROM unnest(COALESCE(add_step.deps_slugs, '{}')) AS d(dep_slug)
  WHERE add_step.deps_slugs IS NOT NULL AND array_length(add_step.deps_slugs, 1) > 0
  ON CONFLICT ON CONSTRAINT deps_pkey DO NOTHING;

  RETURN result_step;
END;
$$;


ALTER FUNCTION "pgflow"."add_step"("flow_slug" "text", "step_slug" "text", "deps_slugs" "text"[], "max_attempts" integer, "base_delay" integer, "timeout" integer, "start_delay" integer, "step_type" "text", "required_input_pattern" "jsonb", "forbidden_input_pattern" "jsonb", "when_unmet" "text", "when_exhausted" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."calculate_retry_delay"("base_delay" numeric, "attempts_count" integer) RETURNS integer
    LANGUAGE "sql" IMMUTABLE PARALLEL SAFE
    SET "search_path" TO ''
    AS $$ select floor(base_delay * power(2, attempts_count))::int $$;


ALTER FUNCTION "pgflow"."calculate_retry_delay"("base_delay" numeric, "attempts_count" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."cascade_complete_taskless_steps"("run_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql"
    AS $$
DECLARE
  v_total_completed int := 0;
  v_iteration_completed int;
  v_iterations int := 0;
  v_max_iterations int := 50;
BEGIN
  -- ==========================================
  -- ITERATIVE CASCADE COMPLETION
  -- ==========================================
  -- Completes taskless steps in waves until none remain
  LOOP
    -- ---------- Safety check ----------
    v_iterations := v_iterations + 1;
    IF v_iterations > v_max_iterations THEN
      RAISE EXCEPTION 'Cascade loop exceeded safety limit of % iterations', v_max_iterations;
    END IF;

    -- ==========================================
    -- COMPLETE READY TASKLESS STEPS
    -- ==========================================
    WITH
    -- ---------- Find steps to complete in topological order ----------
    steps_to_complete AS (
      SELECT ss.run_id, ss.flow_slug, ss.step_slug, s.step_type
      FROM pgflow.step_states ss
      JOIN pgflow.steps s ON s.flow_slug = ss.flow_slug AND s.step_slug = ss.step_slug
      WHERE ss.run_id = cascade_complete_taskless_steps.run_id
        AND ss.status = 'created'
        AND ss.remaining_deps = 0
        AND ss.initial_tasks = 0
      -- Process in topological order to ensure proper cascade
      ORDER BY s.step_index
    ),
    completed AS (
      -- ---------- Complete taskless steps ----------
      -- Steps with initial_tasks=0 and no remaining deps
      -- Store output atomically: map steps get [], single steps get NULL
      UPDATE pgflow.step_states ss
      SET status = 'completed',
          started_at = now(),
          completed_at = now(),
          remaining_tasks = 0,
          -- Set output based on step type
          output = CASE
            WHEN stc.step_type = 'map' THEN '[]'::jsonb
            ELSE NULL  -- Single steps get NULL (for future conditional execution)
          END
      FROM steps_to_complete stc
      WHERE ss.run_id = stc.run_id
        AND ss.step_slug = stc.step_slug
      RETURNING
        ss.*,
        -- Broadcast step:completed event atomically with the UPDATE
        -- Using RETURNING ensures this executes during row processing
        -- and cannot be optimized away by the query planner
        realtime.send(
          jsonb_build_object(
            'event_type', 'step:completed',
            'run_id', ss.run_id,
            'step_slug', ss.step_slug,
            'status', 'completed',
            'started_at', ss.started_at,
            'completed_at', ss.completed_at,
            'remaining_tasks', 0,
            'remaining_deps', 0,
            'output', ss.output  -- Use stored output instead of hardcoded []
          ),
          concat('step:', ss.step_slug, ':completed'),
          concat('pgflow:run:', ss.run_id),
          false
        ) as _broadcast_result  -- Prefix with _ to indicate internal use only
    ),
    -- ---------- Update dependent steps ----------
    -- Propagate completion and empty arrays to dependents
    dep_updates AS (
      UPDATE pgflow.step_states ss
      SET remaining_deps = ss.remaining_deps - dep_count.count,
          -- If the dependent is a map step and its dependency completed with 0 tasks,
          -- set its initial_tasks to 0 as well
          initial_tasks = CASE
            WHEN s.step_type = 'map' AND dep_count.has_zero_tasks
            THEN 0  -- Empty array propagation
            ELSE ss.initial_tasks  -- Keep existing value (including NULL)
          END
      FROM (
        -- Aggregate dependency updates per dependent step
        SELECT
          d.flow_slug,
          d.step_slug as dependent_slug,
          COUNT(*) as count,
          BOOL_OR(c.initial_tasks = 0) as has_zero_tasks
        FROM completed c
        JOIN pgflow.deps d ON d.flow_slug = c.flow_slug
                           AND d.dep_slug = c.step_slug
        GROUP BY d.flow_slug, d.step_slug
      ) dep_count,
      pgflow.steps s
      WHERE ss.run_id = cascade_complete_taskless_steps.run_id
        AND ss.flow_slug = dep_count.flow_slug
        AND ss.step_slug = dep_count.dependent_slug
        AND s.flow_slug = ss.flow_slug
        AND s.step_slug = ss.step_slug
    ),
    -- ---------- Update run counters ----------
    -- Only decrement remaining_steps; let maybe_complete_run handle finalization
    run_updates AS (
      UPDATE pgflow.runs r
      SET remaining_steps = r.remaining_steps - c.completed_count
      FROM (SELECT COUNT(*) AS completed_count FROM completed) c
      WHERE r.run_id = cascade_complete_taskless_steps.run_id
        AND c.completed_count > 0
    )
    -- ---------- Check iteration results ----------
    SELECT COUNT(*) INTO v_iteration_completed FROM completed;

    EXIT WHEN v_iteration_completed = 0;  -- No more steps to complete
    v_total_completed := v_total_completed + v_iteration_completed;
  END LOOP;

  RETURN v_total_completed;
END;
$$;


ALTER FUNCTION "pgflow"."cascade_complete_taskless_steps"("run_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."cascade_resolve_conditions"("run_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  v_run_input jsonb;
  v_run_status text;
  v_first_fail record;
  v_iteration_count int := 0;
  v_max_iterations int := 50;
  v_processed_count int;
  v_run_transitioned boolean;
  v_flow_slug text;
  v_archived_queues int;
BEGIN
  -- ==========================================
  -- GUARD: Early return if run is already terminal
  -- ==========================================
  SELECT r.status, r.input INTO v_run_status, v_run_input
  FROM pgflow.runs r
  WHERE r.run_id = cascade_resolve_conditions.run_id;

  IF v_run_status IN ('failed', 'completed') THEN
    RETURN v_run_status != 'failed';
  END IF;

  -- ==========================================
  -- ITERATE UNTIL CONVERGENCE
  -- ==========================================
  -- After skipping steps, dependents may become ready and need evaluation.
  -- Loop until no more steps are processed.
  LOOP
    v_iteration_count := v_iteration_count + 1;
    IF v_iteration_count > v_max_iterations THEN
      RAISE EXCEPTION 'cascade_resolve_conditions exceeded safety limit of % iterations', v_max_iterations;
    END IF;

    v_processed_count := 0;

    -- ==========================================
    -- PHASE 1a: CHECK FOR FAIL CONDITIONS
    -- ==========================================
    -- Find first step (by topological order) with unmet condition and 'fail' mode.
    -- Condition is unmet when:
    --   (required_input_pattern is set AND input does NOT contain it) OR
    --   (forbidden_input_pattern is set AND input DOES contain it)
    WITH steps_with_conditions AS (
      SELECT
        step_state.flow_slug,
        step_state.step_slug,
        step.required_input_pattern,
        step.forbidden_input_pattern,
        step.when_unmet,
        step.deps_count,
        step.step_index
      FROM pgflow.step_states AS step_state
      JOIN pgflow.steps AS step
        ON step.flow_slug = step_state.flow_slug
        AND step.step_slug = step_state.step_slug
      WHERE step_state.run_id = cascade_resolve_conditions.run_id
        AND step_state.status = 'created'
        AND step_state.remaining_deps = 0
        AND (step.required_input_pattern IS NOT NULL OR step.forbidden_input_pattern IS NOT NULL)
    ),
    step_deps_output AS (
      SELECT
        swc.step_slug,
        jsonb_object_agg(dep_state.step_slug, dep_state.output) AS deps_output
      FROM steps_with_conditions swc
      JOIN pgflow.deps dep ON dep.flow_slug = swc.flow_slug AND dep.step_slug = swc.step_slug
      JOIN pgflow.step_states dep_state
        ON dep_state.run_id = cascade_resolve_conditions.run_id
        AND dep_state.step_slug = dep.dep_slug
        AND dep_state.status = 'completed'  -- Only completed deps (not skipped)
      WHERE swc.deps_count > 0
      GROUP BY swc.step_slug
    ),
    condition_evaluations AS (
      SELECT
        swc.*,
        -- condition_met = (if IS NULL OR input @> if) AND (ifNot IS NULL OR NOT(input @> ifNot))
        (swc.required_input_pattern IS NULL OR
          CASE WHEN swc.deps_count = 0 THEN v_run_input ELSE COALESCE(sdo.deps_output, '{}'::jsonb) END @> swc.required_input_pattern)
        AND
        (swc.forbidden_input_pattern IS NULL OR
          NOT (CASE WHEN swc.deps_count = 0 THEN v_run_input ELSE COALESCE(sdo.deps_output, '{}'::jsonb) END @> swc.forbidden_input_pattern))
        AS condition_met
      FROM steps_with_conditions swc
      LEFT JOIN step_deps_output sdo ON sdo.step_slug = swc.step_slug
    )
    SELECT
      flow_slug,
      step_slug,
      required_input_pattern,
      forbidden_input_pattern
    INTO v_first_fail
    FROM condition_evaluations
    WHERE NOT condition_met AND when_unmet = 'fail'
    ORDER BY step_index
    LIMIT 1;

    -- Handle fail mode: fail step and run, return false
    -- Note: Cannot use "v_first_fail IS NOT NULL" because records with NULL fields
    -- evaluate to NULL in IS NOT NULL checks. Use FOUND instead.
    IF FOUND THEN
      -- Fail the run only if it is still started. The conditional UPDATE takes
      -- the run row lock and rechecks status atomically, so replayed or
      -- concurrent calls cannot duplicate the terminal transition or its events.
      UPDATE pgflow.runs
      SET status = 'failed',
          failed_at = now()
      WHERE pgflow.runs.run_id = cascade_resolve_conditions.run_id
        AND pgflow.runs.status = 'started'
      RETURNING true INTO v_run_transitioned;

      IF v_run_transitioned THEN
        UPDATE pgflow.step_states
        SET status = 'failed',
            failed_at = now(),
            error_message = 'Condition not met'
        WHERE pgflow.step_states.run_id = cascade_resolve_conditions.run_id
          AND pgflow.step_states.step_slug = v_first_fail.step_slug;

        PERFORM realtime.send(
          jsonb_build_object(
            'event_type', 'step:failed',
            'run_id', cascade_resolve_conditions.run_id,
            'step_slug', v_first_fail.step_slug,
            'status', 'failed',
            'error_message', 'Condition not met',
            'failed_at', now()
          ),
          concat('step:', v_first_fail.step_slug, ':failed'),
          concat('pgflow:run:', cascade_resolve_conditions.run_id),
          false
        );

        PERFORM realtime.send(
          jsonb_build_object(
            'event_type', 'run:failed',
            'run_id', cascade_resolve_conditions.run_id,
            'flow_slug', v_first_fail.flow_slug,
            'status', 'failed',
            'error_message', 'Condition not met',
            'failed_at', now()
          ),
          'run:failed',
          concat('pgflow:run:', cascade_resolve_conditions.run_id),
          false
        );

        -- Terminalize every unfinished task across all branches as cancelled,
        -- then archive the messages batched per stored queue route (#650).
        -- Lock-order invariant: always lock/update step_tasks before PGMQ
        -- queue rows; the archive reads the terminalized rows through the CTE.
        WITH cancelled_tasks AS (
          UPDATE pgflow.step_tasks AS task
          SET status = 'cancelled'
          WHERE task.run_id = cascade_resolve_conditions.run_id
            AND task.status IN ('queued', 'started')
          RETURNING task.message_id, task.queue_name
        ),
        archived_messages AS (
          SELECT pgmq.archive(
            ct.queue_name,
            ARRAY_AGG(ct.message_id)
          )
          FROM cancelled_tasks ct
          WHERE ct.message_id IS NOT NULL
          GROUP BY ct.queue_name
        )
        SELECT COUNT(*)::int INTO v_archived_queues
        FROM archived_messages;
      END IF;

      RETURN false;
    END IF;

    -- ==========================================
    -- PHASE 1b: HANDLE SKIP CONDITIONS (with propagation)
    -- ==========================================
    -- Skip steps with unmet conditions and whenUnmet='skip'.
    -- Also decrement remaining_deps on dependents and set initial_tasks=0 for map dependents.
    WITH steps_with_conditions AS (
      SELECT
        step_state.flow_slug,
        step_state.step_slug,
        step.required_input_pattern,
        step.forbidden_input_pattern,
        step.when_unmet,
        step.deps_count,
        step.step_index
      FROM pgflow.step_states AS step_state
      JOIN pgflow.steps AS step
        ON step.flow_slug = step_state.flow_slug
        AND step.step_slug = step_state.step_slug
      WHERE step_state.run_id = cascade_resolve_conditions.run_id
        AND step_state.status = 'created'
        AND step_state.remaining_deps = 0
        AND (step.required_input_pattern IS NOT NULL OR step.forbidden_input_pattern IS NOT NULL)
    ),
    step_deps_output AS (
      SELECT
        swc.step_slug,
        jsonb_object_agg(dep_state.step_slug, dep_state.output) AS deps_output
      FROM steps_with_conditions swc
      JOIN pgflow.deps dep ON dep.flow_slug = swc.flow_slug AND dep.step_slug = swc.step_slug
      JOIN pgflow.step_states dep_state
        ON dep_state.run_id = cascade_resolve_conditions.run_id
        AND dep_state.step_slug = dep.dep_slug
        AND dep_state.status = 'completed'  -- Only completed deps (not skipped)
      WHERE swc.deps_count > 0
      GROUP BY swc.step_slug
    ),
    condition_evaluations AS (
      SELECT
        swc.*,
        -- condition_met = (if IS NULL OR input @> if) AND (ifNot IS NULL OR NOT(input @> ifNot))
        (swc.required_input_pattern IS NULL OR
          CASE WHEN swc.deps_count = 0 THEN v_run_input ELSE COALESCE(sdo.deps_output, '{}'::jsonb) END @> swc.required_input_pattern)
        AND
        (swc.forbidden_input_pattern IS NULL OR
          NOT (CASE WHEN swc.deps_count = 0 THEN v_run_input ELSE COALESCE(sdo.deps_output, '{}'::jsonb) END @> swc.forbidden_input_pattern))
        AS condition_met
      FROM steps_with_conditions swc
      LEFT JOIN step_deps_output sdo ON sdo.step_slug = swc.step_slug
    ),
    unmet_skip_steps AS (
      SELECT * FROM condition_evaluations
      WHERE NOT condition_met AND when_unmet = 'skip'
    ),
    skipped_steps AS (
      UPDATE pgflow.step_states ss
      SET status = 'skipped',
          skip_reason = 'condition_unmet',
          skipped_at = now()
      FROM unmet_skip_steps uss
      WHERE ss.run_id = cascade_resolve_conditions.run_id
        AND ss.step_slug = uss.step_slug
        AND ss.status = 'created'
      RETURNING
        ss.*,
        realtime.send(
          jsonb_build_object(
            'event_type', 'step:skipped',
            'run_id', ss.run_id,
            'flow_slug', ss.flow_slug,
            'step_slug', ss.step_slug,
            'status', 'skipped',
            'skip_reason', 'condition_unmet',
            'skipped_at', ss.skipped_at
          ),
          concat('step:', ss.step_slug, ':skipped'),
          concat('pgflow:run:', ss.run_id),
          false
        ) AS _broadcast_result
    ),
    -- NEW: Update dependent steps (decrement remaining_deps by count of skipped parents, set initial_tasks=0 for maps)
    skipped_parent_counts AS (
      -- Count how many skipped parents each child has
      SELECT
        dep.step_slug AS child_step_slug,
        dep.flow_slug AS child_flow_slug,
        COUNT(*) AS skipped_parent_count
      FROM skipped_steps parent
      JOIN pgflow.deps dep ON dep.flow_slug = parent.flow_slug AND dep.dep_slug = parent.step_slug
      GROUP BY dep.step_slug, dep.flow_slug
    ),
    dependent_updates AS (
      UPDATE pgflow.step_states child_state
      SET remaining_deps = child_state.remaining_deps - spc.skipped_parent_count,
          -- If child is a map step and this skipped step is its only dependency,
          -- set initial_tasks = 0 (skipped dep = empty array)
          initial_tasks = CASE
            WHEN child_step.step_type = 'map' AND child_step.deps_count = 1 THEN 0
            ELSE child_state.initial_tasks
          END
      FROM skipped_parent_counts spc
      JOIN pgflow.steps child_step ON child_step.flow_slug = spc.child_flow_slug AND child_step.step_slug = spc.child_step_slug
      WHERE child_state.run_id = cascade_resolve_conditions.run_id
        AND child_state.step_slug = spc.child_step_slug
    ),
    run_update AS (
      UPDATE pgflow.runs r
      SET remaining_steps = r.remaining_steps - (SELECT COUNT(*) FROM skipped_steps)
      WHERE r.run_id = cascade_resolve_conditions.run_id
        AND (SELECT COUNT(*) FROM skipped_steps) > 0
    )
    SELECT COUNT(*)::int INTO v_processed_count FROM skipped_steps;

    -- ==========================================
    -- PHASE 1c: HANDLE SKIP-CASCADE CONDITIONS
    -- ==========================================
    -- Call _cascade_force_skip_steps for each step with unmet condition and whenUnmet='skip-cascade'.
    -- Process in topological order; _cascade_force_skip_steps is idempotent.
    PERFORM pgflow._cascade_force_skip_steps(cascade_resolve_conditions.run_id, ready_step.step_slug, 'condition_unmet')
    FROM pgflow.step_states AS ready_step
    JOIN pgflow.steps AS step
      ON step.flow_slug = ready_step.flow_slug
      AND step.step_slug = ready_step.step_slug
    LEFT JOIN LATERAL (
      SELECT jsonb_object_agg(dep_state.step_slug, dep_state.output) AS deps_output
      FROM pgflow.deps dep
      JOIN pgflow.step_states dep_state
        ON dep_state.run_id = cascade_resolve_conditions.run_id
        AND dep_state.step_slug = dep.dep_slug
        AND dep_state.status = 'completed'  -- Only completed deps (not skipped)
      WHERE dep.flow_slug = ready_step.flow_slug
        AND dep.step_slug = ready_step.step_slug
    ) AS agg_deps ON step.deps_count > 0
    WHERE ready_step.run_id = cascade_resolve_conditions.run_id
      AND ready_step.status = 'created'
      AND ready_step.remaining_deps = 0
      AND (step.required_input_pattern IS NOT NULL OR step.forbidden_input_pattern IS NOT NULL)
      AND step.when_unmet = 'skip-cascade'
      -- Condition is NOT met when: (if fails) OR (ifNot fails)
      AND NOT (
        (step.required_input_pattern IS NULL OR
          CASE WHEN step.deps_count = 0 THEN v_run_input ELSE COALESCE(agg_deps.deps_output, '{}'::jsonb) END @> step.required_input_pattern)
        AND
        (step.forbidden_input_pattern IS NULL OR
          NOT (CASE WHEN step.deps_count = 0 THEN v_run_input ELSE COALESCE(agg_deps.deps_output, '{}'::jsonb) END @> step.forbidden_input_pattern))
      )
    ORDER BY step.step_index;

    -- Check if run was failed during cascade (e.g., if _cascade_force_skip_steps triggers fail)
    SELECT r.status INTO v_run_status
    FROM pgflow.runs r
    WHERE r.run_id = cascade_resolve_conditions.run_id;

    IF v_run_status IN ('failed', 'completed') THEN
      RETURN v_run_status != 'failed';
    END IF;

    -- Exit loop if no steps were processed in this iteration
    EXIT WHEN v_processed_count = 0;
  END LOOP;

  RETURN true;
END;
$$;


ALTER FUNCTION "pgflow"."cascade_resolve_conditions"("run_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."cleanup_ensure_workers_logs"("retention_hours" integer DEFAULT 24) RETURNS TABLE("cron_deleted" bigint)
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'pgflow', 'cron', 'pg_temp'
    AS $$
with deleted as (
    delete from cron.job_run_details
    where job_run_details.end_time < now() - (cleanup_ensure_workers_logs.retention_hours || ' hours')::interval
    returning 1
  )
  select count(*)::bigint as cron_deleted from deleted
$$;


ALTER FUNCTION "pgflow"."cleanup_ensure_workers_logs"("retention_hours" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "pgflow"."cleanup_ensure_workers_logs"("retention_hours" integer) IS 'Cleans up old cron job run details to prevent table growth.
Default retention is 24 hours. HTTP response logs (net._http_response) are
automatically cleaned by pg_net with a 6-hour TTL, so they are not cleaned here.
This function follows the standard pg_cron maintenance pattern recommended by
AWS RDS, Neon, and Supabase documentation.';



CREATE TABLE IF NOT EXISTS "pgflow"."step_tasks" (
    "flow_slug" "text" NOT NULL,
    "run_id" "uuid" NOT NULL,
    "step_slug" "text" NOT NULL,
    "message_id" bigint,
    "task_index" integer DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'queued'::"text" NOT NULL,
    "attempts_count" integer DEFAULT 0 NOT NULL,
    "error_message" "text",
    "output" "jsonb",
    "queued_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    "failed_at" timestamp with time zone,
    "started_at" timestamp with time zone,
    "last_worker_id" "uuid",
    "requeued_count" integer DEFAULT 0 NOT NULL,
    "last_requeued_at" timestamp with time zone,
    "permanently_stalled_at" timestamp with time zone,
    "queue_name" "text" NOT NULL,
    CONSTRAINT "attempts_count_nonnegative" CHECK (("attempts_count" >= 0)),
    CONSTRAINT "completed_at_is_after_queued_at" CHECK ((("completed_at" IS NULL) OR ("completed_at" >= "queued_at"))),
    CONSTRAINT "completed_at_is_after_started_at" CHECK ((("completed_at" IS NULL) OR ("started_at" IS NULL) OR ("completed_at" >= "started_at"))),
    CONSTRAINT "completed_at_or_failed_at" CHECK ((NOT (("completed_at" IS NOT NULL) AND ("failed_at" IS NOT NULL)))),
    CONSTRAINT "failed_at_is_after_queued_at" CHECK ((("failed_at" IS NULL) OR ("failed_at" >= "queued_at"))),
    CONSTRAINT "failed_at_is_after_started_at" CHECK ((("failed_at" IS NULL) OR ("started_at" IS NULL) OR ("failed_at" >= "started_at"))),
    CONSTRAINT "output_valid_only_for_completed" CHECK ((("output" IS NULL) OR ("status" = ANY (ARRAY['completed'::"text", 'failed'::"text"])))),
    CONSTRAINT "queue_name_is_valid" CHECK ("pgflow"."is_valid_queue_name"("queue_name")),
    CONSTRAINT "started_at_is_after_queued_at" CHECK ((("started_at" IS NULL) OR ("started_at" >= "queued_at"))),
    CONSTRAINT "valid_status" CHECK (("status" = ANY (ARRAY['queued'::"text", 'started'::"text", 'completed'::"text", 'failed'::"text", 'skipped'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "pgflow"."step_tasks" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."complete_task"("run_id" "uuid", "step_slug" "text", "task_index" integer, "output" "jsonb") RETURNS SETOF "pgflow"."step_tasks"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  v_step_state pgflow.step_states%ROWTYPE;
  v_dependent_map_slug text;
  v_run_record pgflow.runs%ROWTYPE;
  v_step_record pgflow.step_states%ROWTYPE;
  v_violation_archived_queues int;
begin

IF EXISTS (SELECT 1 FROM pgflow.runs WHERE pgflow.runs.run_id = complete_task.run_id AND pgflow.runs.status = 'failed') THEN
  RETURN QUERY SELECT * FROM pgflow.step_tasks
    WHERE pgflow.step_tasks.run_id = complete_task.run_id
      AND pgflow.step_tasks.step_slug = complete_task.step_slug
      AND pgflow.step_tasks.task_index = complete_task.task_index;
  RETURN;
END IF;

SELECT * INTO v_run_record FROM pgflow.runs
WHERE pgflow.runs.run_id = complete_task.run_id
FOR UPDATE;

SELECT * INTO v_step_record FROM pgflow.step_states
WHERE pgflow.step_states.run_id = complete_task.run_id
  AND pgflow.step_states.step_slug = complete_task.step_slug
FOR UPDATE;

IF v_run_record.status = 'failed' THEN
  -- Archive the task message if present (no-op when already archived)
  PERFORM pgflow._archive_task_message(
    complete_task.run_id,
    complete_task.step_slug,
    complete_task.task_index
  );
  -- Return the current task row without any mutations
  RETURN QUERY SELECT * FROM pgflow.step_tasks
    WHERE pgflow.step_tasks.run_id = complete_task.run_id
      AND pgflow.step_tasks.step_slug = complete_task.step_slug
      AND pgflow.step_tasks.task_index = complete_task.task_index;
  RETURN;
END IF;

IF v_step_record.status != 'started' THEN
  -- Archive the task message if present (prevents stuck work), through the
  -- task's stored queue snapshot (#650)
  PERFORM pgflow._archive_task_message(
    complete_task.run_id,
    complete_task.step_slug,
    complete_task.task_index
  );
  -- Return the current task row without any mutations
  RETURN QUERY SELECT * FROM pgflow.step_tasks
    WHERE pgflow.step_tasks.run_id = complete_task.run_id
      AND pgflow.step_tasks.step_slug = complete_task.step_slug
      AND pgflow.step_tasks.task_index = complete_task.task_index;
  RETURN;
END IF;

SELECT child_step.step_slug INTO v_dependent_map_slug
FROM pgflow.deps dependency
JOIN pgflow.steps child_step ON child_step.flow_slug = dependency.flow_slug
                             AND child_step.step_slug = dependency.step_slug
JOIN pgflow.steps parent_step ON parent_step.flow_slug = dependency.flow_slug
                              AND parent_step.step_slug = dependency.dep_slug
JOIN pgflow.step_states child_state ON child_state.flow_slug = child_step.flow_slug
                                    AND child_state.step_slug = child_step.step_slug
WHERE dependency.dep_slug = complete_task.step_slug  -- parent is the completing step
  AND dependency.flow_slug = v_run_record.flow_slug
  AND parent_step.step_type = 'single'  -- Only validate single steps
  AND child_step.step_type = 'map'
  AND child_state.run_id = complete_task.run_id
  AND child_state.initial_tasks IS NULL
  AND (complete_task.output IS NULL OR jsonb_typeof(complete_task.output) != 'array')
LIMIT 1;

IF v_dependent_map_slug IS NOT NULL THEN
  -- Mark current task as failed FIRST and store the output that caused the
  -- violation, so the task row is terminal before any queue row is touched.
  UPDATE pgflow.step_tasks
  SET status = 'failed',
      failed_at = now(),
      output = complete_task.output,  -- Store the output that caused the violation
      error_message = '[TYPE_VIOLATION] Produced ' ||
                     CASE WHEN complete_task.output IS NULL THEN 'null'
                          ELSE jsonb_typeof(complete_task.output) END ||
                     ' instead of array'
  WHERE pgflow.step_tasks.run_id = complete_task.run_id
    AND pgflow.step_tasks.step_slug = complete_task.step_slug
    AND pgflow.step_tasks.task_index = complete_task.task_index;

  -- Mark run as failed immediately
  UPDATE pgflow.runs
  SET status = 'failed',
      failed_at = now()
  WHERE pgflow.runs.run_id = complete_task.run_id;

  -- Broadcast run:failed event
  -- Uses PERFORM pattern to ensure execution (proven reliable pattern in this function)
  PERFORM realtime.send(
    jsonb_build_object(
      'event_type', 'run:failed',
      'run_id', complete_task.run_id,
      'flow_slug', v_run_record.flow_slug,
      'status', 'failed',
      'failed_at', now()
    ),
    'run:failed',
    concat('pgflow:run:', complete_task.run_id),
    false
  );

  -- Mark step state as failed
  UPDATE pgflow.step_states
  SET status = 'failed',
      failed_at = now(),
      error_message = '[TYPE_VIOLATION] Map step ' || v_dependent_map_slug ||
                     ' expects array input but dependency ' || complete_task.step_slug ||
                     ' produced ' || CASE WHEN complete_task.output IS NULL THEN 'null'
                                         ELSE jsonb_typeof(complete_task.output) END
  WHERE pgflow.step_states.run_id = complete_task.run_id
    AND pgflow.step_states.step_slug = complete_task.step_slug;

  -- Broadcast step:failed event
  -- Uses PERFORM pattern to ensure execution (proven reliable pattern in this function)
  PERFORM realtime.send(
    jsonb_build_object(
      'event_type', 'step:failed',
      'run_id', complete_task.run_id,
      'step_slug', complete_task.step_slug,
      'status', 'failed',
      'error_message', '[TYPE_VIOLATION] Map step ' || v_dependent_map_slug ||
                      ' expects array input but dependency ' || complete_task.step_slug ||
                      ' produced ' || CASE WHEN complete_task.output IS NULL THEN 'null'
                                          ELSE jsonb_typeof(complete_task.output) END,
      'failed_at', now()
    ),
    concat('step:', complete_task.step_slug, ':failed'),
    concat('pgflow:run:', complete_task.run_id),
    false
  );

  -- Terminalize every other unfinished task as cancelled, then archive the
  -- culprit and cancelled messages batched per stored queue route (#650).
  -- Lock-order invariant: always lock/update step_tasks before PGMQ queue
  -- rows; the archive reads the terminalized rows through the CTE.
  -- The culprit task is already terminal (failed above), so it is excluded
  -- from the cancellation set.
  WITH cancelled_tasks AS (
    UPDATE pgflow.step_tasks AS task
    SET status = 'cancelled'
    WHERE task.run_id = complete_task.run_id
      AND task.status IN ('queued', 'started')
    RETURNING task.message_id, task.queue_name
  ),
  culprit_task AS (
    -- Terminal culprit row: safe to read for its message id after terminalization
    SELECT st.message_id, st.queue_name
    FROM pgflow.step_tasks st
    WHERE st.run_id = complete_task.run_id
      AND st.step_slug = complete_task.step_slug
      AND st.task_index = complete_task.task_index
      AND st.message_id IS NOT NULL
  ),
  terminal_messages AS (
    SELECT message_id, queue_name FROM culprit_task
    UNION ALL
    SELECT message_id, queue_name FROM cancelled_tasks WHERE message_id IS NOT NULL
  ),
  archived_messages AS (
    SELECT pgmq.archive(
      tm.queue_name,
      ARRAY_AGG(tm.message_id)
    )
    FROM terminal_messages tm
    GROUP BY tm.queue_name
  )
  SELECT COUNT(*)::int INTO v_violation_archived_queues
  FROM archived_messages;

  -- Return the failed task row (API contract: always return task row)
  RETURN QUERY
  SELECT * FROM pgflow.step_tasks st
  WHERE st.run_id = complete_task.run_id
    AND st.step_slug = complete_task.step_slug
    AND st.task_index = complete_task.task_index;
  RETURN;
END IF;

WITH
task AS (
  UPDATE pgflow.step_tasks
  SET
    status = 'completed',
    completed_at = now(),
    output = complete_task.output
  WHERE pgflow.step_tasks.run_id = complete_task.run_id
    AND pgflow.step_tasks.step_slug = complete_task.step_slug
    AND pgflow.step_tasks.task_index = complete_task.task_index
    AND pgflow.step_tasks.status = 'started'
  RETURNING *
),
step_def AS (
  SELECT step.step_type
  FROM pgflow.steps step
  JOIN pgflow.runs run ON run.flow_slug = step.flow_slug
  WHERE run.run_id = complete_task.run_id
    AND step.step_slug = complete_task.step_slug
),
step_state AS (
  UPDATE pgflow.step_states
  SET
    status = CASE
    WHEN pgflow.step_states.remaining_tasks = 1 THEN 'completed'  -- Will be 0 after decrement
    ELSE 'started'
    END,
    completed_at = CASE
    WHEN pgflow.step_states.remaining_tasks = 1 THEN now()  -- Will be 0 after decrement
    ELSE NULL
    END,
    remaining_tasks = pgflow.step_states.remaining_tasks - 1,
    -- Store output atomically with completion (only when remaining_tasks = 1, meaning step completes)
    output = CASE
      -- Single step: store task output directly when completing
      WHEN (SELECT step_type FROM step_def) = 'single' AND pgflow.step_states.remaining_tasks = 1 THEN
        complete_task.output
      -- Map step: aggregate on completion (ordered by task_index)
      WHEN (SELECT step_type FROM step_def) = 'map' AND pgflow.step_states.remaining_tasks = 1 THEN
        (SELECT COALESCE(jsonb_agg(all_outputs.output ORDER BY all_outputs.task_index), '[]'::jsonb)
         FROM (
           -- All previously completed tasks
           SELECT st.output, st.task_index
           FROM pgflow.step_tasks st
           WHERE st.run_id = complete_task.run_id
             AND st.step_slug = complete_task.step_slug
             AND st.status = 'completed'
           UNION ALL
           -- Current task being completed (not yet visible as completed in snapshot)
           SELECT complete_task.output, complete_task.task_index
         ) all_outputs)
      ELSE pgflow.step_states.output
    END
  FROM task
  WHERE pgflow.step_states.run_id = complete_task.run_id
    AND pgflow.step_states.step_slug = complete_task.step_slug
  RETURNING pgflow.step_states.*
),
child_steps AS (
  SELECT deps.step_slug AS child_step_slug
  FROM pgflow.deps deps
  JOIN step_state parent_state ON parent_state.status = 'completed' AND deps.flow_slug = parent_state.flow_slug
  WHERE deps.dep_slug = complete_task.step_slug  -- dep_slug is the parent, step_slug is the child
  ORDER BY deps.step_slug  -- Ensure consistent ordering
),
child_steps_lock AS (
  SELECT * FROM pgflow.step_states
  WHERE pgflow.step_states.run_id = complete_task.run_id
    AND pgflow.step_states.step_slug IN (SELECT child_step_slug FROM child_steps)
  FOR UPDATE
),
child_steps_update AS (
  UPDATE pgflow.step_states child_state
  SET remaining_deps = child_state.remaining_deps - 1,
      -- Resolve NULL initial_tasks for child map steps
      -- This is where child maps learn their array size from the parent
      -- This CTE only runs when the parent step is complete (see child_steps JOIN)
      initial_tasks = CASE
        WHEN child_step.step_type = 'map' AND child_state.initial_tasks IS NULL THEN
          CASE
            WHEN parent_step.step_type = 'map' THEN
              -- Map->map: Count all completed tasks from parent map
              -- We add 1 because the current task is being completed in this transaction
              -- but isn't yet visible as 'completed' in the step_tasks table
              -- TODO: Refactor to use future column step_states.total_tasks
              -- Would eliminate the COUNT query and just use parent_state.total_tasks
              (SELECT COUNT(*)::int + 1
               FROM pgflow.step_tasks parent_tasks
               WHERE parent_tasks.run_id = complete_task.run_id
                 AND parent_tasks.step_slug = complete_task.step_slug
                 AND parent_tasks.status = 'completed'
                 AND parent_tasks.task_index != complete_task.task_index)
            ELSE
              -- Single->map: Use output array length (single steps complete immediately)
              CASE
                WHEN complete_task.output IS NOT NULL
                     AND jsonb_typeof(complete_task.output) = 'array' THEN
                  jsonb_array_length(complete_task.output)
                ELSE NULL  -- Keep NULL if not an array
              END
          END
        ELSE child_state.initial_tasks  -- Keep existing value (including NULL)
      END
  FROM child_steps children
  JOIN pgflow.steps child_step ON child_step.flow_slug = (SELECT r.flow_slug FROM pgflow.runs r WHERE r.run_id = complete_task.run_id)
                               AND child_step.step_slug = children.child_step_slug
  JOIN pgflow.steps parent_step ON parent_step.flow_slug = (SELECT r.flow_slug FROM pgflow.runs r WHERE r.run_id = complete_task.run_id)
                                AND parent_step.step_slug = complete_task.step_slug
  WHERE child_state.run_id = complete_task.run_id
    AND child_state.step_slug = children.child_step_slug
)
UPDATE pgflow.runs
SET remaining_steps = pgflow.runs.remaining_steps - 1
FROM step_state
WHERE pgflow.runs.run_id = complete_task.run_id
  AND step_state.status = 'completed';


SELECT * INTO v_step_state FROM pgflow.step_states
WHERE pgflow.step_states.run_id = complete_task.run_id AND pgflow.step_states.step_slug = complete_task.step_slug;

IF v_step_state.status = 'completed' THEN
  -- Broadcast step:completed event FIRST (before cascade)
  -- This ensures parent broadcasts before its dependent children
  -- Use stored output from step_states (set atomically during status transition)
  PERFORM realtime.send(
    jsonb_build_object(
      'event_type', 'step:completed',
      'run_id', complete_task.run_id,
      'step_slug', complete_task.step_slug,
      'status', 'completed',
      'output', v_step_state.output,  -- Use stored output instead of re-aggregating
      'completed_at', v_step_state.completed_at
    ),
    concat('step:', complete_task.step_slug, ':completed'),
    concat('pgflow:run:', complete_task.run_id),
    false
  );

  -- THEN evaluate conditions on newly-ready dependent steps
  -- This must happen before cascade_complete_taskless_steps so that
  -- skipped steps can set initial_tasks=0 for their map dependents
  IF NOT pgflow.cascade_resolve_conditions(complete_task.run_id) THEN
    -- Run was failed due to a condition with when_unmet='fail'
    -- Archive the current task's message before returning
    PERFORM pgflow._archive_task_message(
      complete_task.run_id,
      complete_task.step_slug,
      complete_task.task_index
    );
    RETURN QUERY SELECT * FROM pgflow.step_tasks
      WHERE pgflow.step_tasks.run_id = complete_task.run_id
        AND pgflow.step_tasks.step_slug = complete_task.step_slug
        AND pgflow.step_tasks.task_index = complete_task.task_index;
    RETURN;
  END IF;

  -- THEN cascade complete any taskless steps that are now ready
  -- This ensures dependent children broadcast AFTER their parent
  PERFORM pgflow.cascade_complete_taskless_steps(complete_task.run_id);
END IF;

PERFORM (
  WITH completed_tasks AS (
    SELECT st.queue_name, st.message_id
    FROM pgflow.step_tasks st
    WHERE st.run_id = complete_task.run_id
      AND st.step_slug = complete_task.step_slug
      AND st.task_index = complete_task.task_index
      AND st.status = 'completed'
  )
  SELECT pgmq.archive(ct.queue_name, ct.message_id)
  FROM completed_tasks ct
  WHERE EXISTS (SELECT 1 FROM completed_tasks)
);

PERFORM pgflow.start_ready_steps(complete_task.run_id);

PERFORM pgflow.maybe_complete_run(complete_task.run_id);

RETURN QUERY SELECT *
FROM pgflow.step_tasks AS step_task
WHERE step_task.run_id = complete_task.run_id
  AND step_task.step_slug = complete_task.step_slug
  AND step_task.task_index = complete_task.task_index;

end;
$$;


ALTER FUNCTION "pgflow"."complete_task"("run_id" "uuid", "step_slug" "text", "task_index" integer, "output" "jsonb") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "pgflow"."flows" (
    "flow_slug" "text" NOT NULL,
    "opt_max_attempts" integer DEFAULT 3 NOT NULL,
    "opt_base_delay" integer DEFAULT 1 NOT NULL,
    "opt_timeout" integer DEFAULT 60 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "queue_mode" "text" DEFAULT 'flow'::"text" NOT NULL,
    CONSTRAINT "opt_base_delay_is_nonnegative" CHECK (("opt_base_delay" >= 0)),
    CONSTRAINT "opt_max_attempts_is_nonnegative" CHECK (("opt_max_attempts" >= 0)),
    CONSTRAINT "opt_timeout_is_positive" CHECK (("opt_timeout" > 0)),
    CONSTRAINT "queue_mode_is_valid" CHECK (("queue_mode" = ANY (ARRAY['flow'::"text", 'step'::"text"]))),
    CONSTRAINT "slug_is_valid" CHECK ("pgflow"."is_valid_slug"("flow_slug"))
);


ALTER TABLE "pgflow"."flows" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."create_flow"("flow_slug" "text", "max_attempts" integer DEFAULT NULL::integer, "base_delay" integer DEFAULT NULL::integer, "timeout" integer DEFAULT NULL::integer) RETURNS "pgflow"."flows"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  v_flow pgflow.flows;
  v_existing_mode text;
begin
  -- Serialize with ensure_flow_compiled and every other definition writer on
  -- the same normalized flow identity (#651): concurrent compilation and
  -- incremental definition must not interleave queue checks and creates.
  -- Advisory xact locks re-enter freely in one transaction, so the
  -- _create_flow_from_shape path calling create_flow() under
  -- ensure_flow_compiled's lock cannot self-deadlock. The lock is taken
  -- before any table or queue access.
  perform pg_advisory_xact_lock(1, hashtext(lower(create_flow.flow_slug)));

  if not exists (
    select 1
    from pgflow.flows as flow
    where lower(flow.flow_slug) = lower(create_flow.flow_slug)
  ) and exists (
    select 1
    from pgmq.list_queues() as listed
    where lower(listed.queue_name) = lower(create_flow.flow_slug)
  ) then
    raise exception
      'cannot create flow "%": queue "%" is already in use by another owner',
      create_flow.flow_slug, lower(create_flow.flow_slug)
      using errcode = 'unique_violation';
  end if;

  select flow.queue_mode into v_existing_mode
  from pgflow.flows as flow
  where flow.flow_slug = create_flow.flow_slug;

  insert into pgflow.flows (flow_slug, opt_max_attempts, opt_base_delay, opt_timeout)
  values (
    create_flow.flow_slug,
    coalesce(max_attempts, 3),
    coalesce(base_delay, 5),
    coalesce(timeout, 60)
  )
  on conflict on constraint flows_pkey
  do update
  set flow_slug = pgflow.flows.flow_slug -- Dummy update
  returning * into v_flow;

  -- Ensure the default queue exists, including for an empty flow. Reuse the
  -- listed queue when it exists under any spelling of the normalized name.
  -- An existing step-mode definition owns no default queue: never create an
  -- unused one for it (#651).
  if coalesce(v_existing_mode, 'flow') = 'flow' then
    if not exists (
      select 1
      from pgmq.list_queues() as listed
      where lower(listed.queue_name) = lower(create_flow.flow_slug)
    ) then
      perform pgmq.create(lower(create_flow.flow_slug));
    end if;
  end if;

  return v_flow;
end;
$$;


ALTER FUNCTION "pgflow"."create_flow"("flow_slug" "text", "max_attempts" integer, "base_delay" integer, "timeout" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."delete_flow_and_data"("p_flow_slug" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  v_queue_mode text;
BEGIN
  -- Serialize with ensure_flow_compiled and every other definition writer on
  -- the same normalized flow identity (#651): deletion must not interleave
  -- with a concurrent compilation of the same flow. Re-entrant under
  -- ensure_flow_compiled's lock (local recompilation deletes before it
  -- recompiles); taken before any table or queue access.
  PERFORM pg_advisory_xact_lock(1, hashtext(lower(delete_flow_and_data.p_flow_slug)));

  -- Only an exact pgflow.flows row authorizes destructive queue work: a
  -- nonexistent or wrong-case slug must not drop any queue (#650). The
  -- data deletes below stay exact-match and no-op without the row.
  SELECT flow.queue_mode INTO v_queue_mode
  FROM pgflow.flows AS flow
  WHERE flow.flow_slug = p_flow_slug;

  IF v_queue_mode IS NOT NULL THEN
    -- Drop queues and archive tables (pgmq) using persisted routes. The
    -- listed spelling is resolved fresh on every call; message operations
    -- never need it because PGMQ normalizes names itself.
    PERFORM pgmq.drop_queue(pgflow._listed_queue_name(route.queue_name))
    FROM (
      SELECT DISTINCT queue_name
      FROM pgflow.steps
      WHERE flow_slug = p_flow_slug
      UNION
      -- Flow mode also owns the default queue, including for an empty
      -- flow with no persisted routes. Step mode never touches it (#651).
      SELECT lower(p_flow_slug)
      WHERE v_queue_mode = 'flow'
    ) AS route;
  END IF;

  -- Delete all associated data in the correct order (respecting FK constraints)
  DELETE FROM pgflow.step_tasks AS task WHERE task.flow_slug = p_flow_slug;
  DELETE FROM pgflow.step_states AS state WHERE state.flow_slug = p_flow_slug;
  DELETE FROM pgflow.runs AS run WHERE run.flow_slug = p_flow_slug;
  DELETE FROM pgflow.deps AS dep WHERE dep.flow_slug = p_flow_slug;
  DELETE FROM pgflow.steps AS step WHERE step.flow_slug = p_flow_slug;
  DELETE FROM pgflow.flows AS flow WHERE flow.flow_slug = p_flow_slug;
END;
$$;


ALTER FUNCTION "pgflow"."delete_flow_and_data"("p_flow_slug" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."ensure_flow_compiled"("flow_slug" "text", "shape" "jsonb", "queue_mode" "text" DEFAULT 'flow'::"text", "route_map" "jsonb" DEFAULT NULL::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  v_lock_key int;
  v_flow_exists boolean;
  v_db_shape jsonb;
  v_differences text[];
  v_routing_differences text[];
  v_is_local boolean;
  v_queue_mode text := coalesce(ensure_flow_compiled.queue_mode, 'flow');
  v_routes jsonb;
  v_supplied jsonb;
  v_expected text[];
  v_actual text[];
  v_idx int;
  v_kind text;
BEGIN
  -- Generate lock key from the normalized flow identity (deterministic hash)
  v_lock_key := hashtext(lower(ensure_flow_compiled.flow_slug));

  -- Acquire transaction-level advisory lock
  -- Serializes concurrent compilation attempts for same flow
  PERFORM pg_advisory_xact_lock(1, v_lock_key);

  -- Derive the complete authoritative route map before any mutation
  v_routes := pgflow._derive_queue_routes(ensure_flow_compiled.flow_slug, ensure_flow_compiled.shape, v_queue_mode);

  -- A supplied route map must match the derivation exactly: no missing,
  -- extra, duplicate, reordered, or mismatched entries.
  v_supplied := ensure_flow_compiled.route_map;
  IF v_supplied IS NOT NULL THEN
    IF jsonb_array_length(v_supplied) <> jsonb_array_length(v_routes) THEN
      RAISE EXCEPTION
        'supplied route map for flow "%" has % entries but % step(s) was derived',
        ensure_flow_compiled.flow_slug, jsonb_array_length(v_supplied), jsonb_array_length(v_routes)
        USING detail = 'The route map must cover the complete ordered shape exactly.',
        hint = 'Pass withStepQueues() route snapshots or omit the map to let SQL derive it.';
    END IF;
    FOR v_idx IN 0..jsonb_array_length(v_routes) - 1 LOOP
      IF (v_supplied->v_idx->>'stepSlug') IS DISTINCT FROM (v_routes->v_idx->>'stepSlug')
        OR (v_supplied->v_idx->>'queueName') IS DISTINCT FROM (v_routes->v_idx->>'queueName') THEN
        RAISE EXCEPTION
          'supplied route map for flow "%" disagrees with the derived route at position %',
          ensure_flow_compiled.flow_slug, v_idx + 1
          USING detail = format(
            'Supplied (%s, %s); derived (%s, %s).',
            v_supplied->v_idx->>'stepSlug', v_supplied->v_idx->>'queueName',
            v_routes->v_idx->>'stepSlug', v_routes->v_idx->>'queueName'
          ),
          hint = 'SQL derives queue names from the flow slug, step slugs, and shape order; fix the supplied map.';
      END IF;
    END LOOP;
  END IF;

  -- 1. Check if flow exists
  SELECT EXISTS(SELECT 1 FROM pgflow.flows AS flow WHERE flow.flow_slug = ensure_flow_compiled.flow_slug)
  INTO v_flow_exists;

  -- 2. If flow missing: compile (both environments)
  IF NOT v_flow_exists THEN
    PERFORM pgflow._create_flow_from_shape(ensure_flow_compiled.flow_slug, ensure_flow_compiled.shape, v_queue_mode);
    RETURN jsonb_build_object('status', 'compiled', 'differences', '[]'::jsonb, 'mismatchKind', null);
  END IF;

  -- 3. Compare shape and, independently, queue mode and complete route map
  v_db_shape := pgflow._get_flow_shape(ensure_flow_compiled.flow_slug);
  v_differences := pgflow._compare_flow_shapes(ensure_flow_compiled.shape, v_db_shape);

  SELECT array_agg(route.step_slug || ' -> ' || route.queue_name)
  INTO v_actual
  FROM (
    SELECT s.step_slug, s.queue_name
    FROM pgflow.steps AS s
    WHERE s.flow_slug = ensure_flow_compiled.flow_slug
    ORDER BY s.step_index
  ) AS route;

  SELECT array_agg(route.step_slug || ' -> ' || route.queue_name)
  INTO v_expected
  FROM (
    SELECT r.obj->>'stepSlug' AS step_slug, r.obj->>'queueName' AS queue_name
    FROM jsonb_array_elements(v_routes) WITH ORDINALITY AS r(obj, ord)
    ORDER BY r.ord
  ) AS route;

  v_routing_differences := '{}';

  IF (SELECT f.queue_mode FROM pgflow.flows AS f WHERE f.flow_slug = ensure_flow_compiled.flow_slug)
     IS DISTINCT FROM v_queue_mode THEN
    v_routing_differences := array_append(
      v_routing_differences,
      format(
        'Queue mode differs: database has ''%s'', worker expects ''%s''',
        (SELECT f.queue_mode FROM pgflow.flows AS f WHERE f.flow_slug = ensure_flow_compiled.flow_slug),
        v_queue_mode
      )
    );
  END IF;

  IF v_actual IS DISTINCT FROM v_expected THEN
    v_routing_differences := array_append(
      v_routing_differences,
      format(
        'Step routes differ: database has [%s], worker expects [%s]',
        coalesce(array_to_string(v_actual, ', '), ''),
        coalesce(array_to_string(v_expected, ', '), '')
      )
    );
  END IF;

  -- 4. Everything matches: before returning verified, run the shared
  -- route preflight under this transaction's normalized advisory lock
  -- (#651). Every startup checks its queues: compilation and local
  -- recompilation preflight through _create_flow_from_shape, and a
  -- verified startup preflights here. Cross-flow references and ambiguous
  -- case-insensitive listed-queue matches are rejected even for an
  -- already-existing verified definition; the one exact listed queue is
  -- allowed only because the verified definition owns that route.
  IF array_length(v_differences, 1) IS NULL AND array_length(v_routing_differences, 1) IS NULL THEN
    IF v_queue_mode = 'step' THEN
      PERFORM pgflow._assert_step_queue_available(
        ensure_flow_compiled.flow_slug,
        route->>'queueName'
      )
      FROM jsonb_array_elements(v_routes) AS route;
    END IF;

    RETURN jsonb_build_object('status', 'verified', 'differences', '[]'::jsonb, 'mismatchKind', null);
  END IF;

  -- Routing drift counts as the dedicated routing mismatch kind only when
  -- the shape itself matches: a shape change can imply route changes because
  -- routes derive from the shape order.
  v_kind := CASE
    WHEN array_length(v_differences, 1) IS NULL
      AND array_length(v_routing_differences, 1) IS NOT NULL
    THEN 'routing' ELSE 'shape' END;
  v_differences := v_differences || v_routing_differences;

  -- 5. Auto-detect environment via is_local()
  v_is_local := pgflow.is_local();

  -- Local mode is the only destructive branch; production mismatches never
  -- delete data and return mismatch so worker startup fails.
  IF v_is_local THEN
    -- Recompile in local/dev: full deletion + fresh compile. The complete
    -- derivation above already succeeded, so an invalid recompilation
    -- (for example a foreign queue collision) rolls the whole statement
    -- back, preserving the old definition and queues.
    PERFORM pgflow.delete_flow_and_data(ensure_flow_compiled.flow_slug);
    PERFORM pgflow._create_flow_from_shape(ensure_flow_compiled.flow_slug, ensure_flow_compiled.shape, v_queue_mode);
    RETURN jsonb_build_object('status', 'recompiled', 'differences', to_jsonb(v_differences), 'mismatchKind', null);
  ELSE
    -- Fail in production; routing drift is reported with a dedicated kind
    RETURN jsonb_build_object(
      'status', 'mismatch',
      'differences', to_jsonb(v_differences),
      'mismatchKind', v_kind
    );
  END IF;
END;
$$;


ALTER FUNCTION "pgflow"."ensure_flow_compiled"("flow_slug" "text", "shape" "jsonb", "queue_mode" "text", "route_map" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."ensure_workers"() RETURNS TABLE("function_name" "text", "invoked" boolean, "request_id" bigint)
    LANGUAGE "sql"
    AS $$
with
    -- Detect environment
    env as (
      select pgflow.is_local() as is_local
    ),

    -- Get credentials: Local mode uses hardcoded URL, production uses vault secrets
    -- Empty strings are treated as NULL using nullif()
    -- pgflow_auth_secret takes priority over supabase_service_role_key for production auth
    credentials as (
      select
        case
          when (select is_local from env) then null
          else coalesce(
            nullif((select decrypted_secret from vault.decrypted_secrets where name = 'pgflow_auth_secret'), ''),
            nullif((select decrypted_secret from vault.decrypted_secrets where name = 'supabase_service_role_key'), '')
          )
        end as service_role_key,
        case
          when (select is_local from env) then 'http://kong:8000/functions/v1'
          else (select 'https://' || nullif(decrypted_secret, '') || '.supabase.co/functions/v1' from vault.decrypted_secrets where name = 'supabase_project_id')
        end as base_url
    ),

    -- Only HTTP-started worker functions are supervised via HTTP pings.
    http_worker_functions as (
      select wf.function_name, wf.debounce, wf.last_invoked_at
      from pgflow.worker_functions as wf
      where wf.enabled = true
        and wf.start_mode = 'http'
    ),

    -- Find functions that pass the debounce check
    debounce_passed as (
      select wf.function_name, wf.debounce
      from http_worker_functions as wf
      where wf.last_invoked_at is null
        or wf.last_invoked_at < now() - wf.debounce
    ),

    -- Find functions that have at least one alive worker
    functions_with_alive_workers as (
      select distinct w.function_name
      from pgflow.workers as w
      inner join debounce_passed as dp on w.function_name = dp.function_name
      where w.stopped_at is null
        and w.deprecated_at is null
        and w.last_heartbeat_at > now() - dp.debounce
    ),

    -- Determine which functions should be invoked
    -- Local mode: all enabled functions (bypass debounce AND alive workers check)
    -- Production mode: only functions that pass debounce AND have no alive workers
    functions_to_invoke as (
      select wf.function_name
      from http_worker_functions as wf
      where pgflow.is_local() = true  -- Local: all enabled HTTP functions
        or (
          -- Production: debounce + no alive workers
          wf.function_name in (select dp.function_name from debounce_passed as dp)
          and wf.function_name not in (select faw.function_name from functions_with_alive_workers as faw)
        )
    ),

    -- Make HTTP requests and capture request_ids
    http_requests as (
      select
        fti.function_name,
        net.http_post(
          url => c.base_url || '/' || fti.function_name,
          headers => case
            when e.is_local then '{}'::jsonb
            else jsonb_build_object(
              'Content-Type', 'application/json',
              'Authorization', 'Bearer ' || c.service_role_key
            )
          end,
          body => '{}'::jsonb
        ) as request_id
      from functions_to_invoke as fti
      cross join credentials as c
      cross join env as e
      where c.base_url is not null
        and (e.is_local or c.service_role_key is not null)
    ),

    -- Update last_invoked_at for invoked functions
    updated as (
      update pgflow.worker_functions as wf
      set last_invoked_at = clock_timestamp()
      from http_requests as hr
      where wf.function_name = hr.function_name
      returning wf.function_name
    )

  select u.function_name, true as invoked, hr.request_id
  from updated as u
  inner join http_requests as hr on u.function_name = hr.function_name
$$;


ALTER FUNCTION "pgflow"."ensure_workers"() OWNER TO "postgres";


COMMENT ON FUNCTION "pgflow"."ensure_workers"() IS 'Ensures worker functions are running by pinging them via HTTP when needed.
In local mode: pings ALL enabled functions (ignores debounce AND alive workers check).
In production mode: only pings functions that pass debounce AND have no alive workers.
Debounce: skips functions pinged within their debounce interval (production only).
Credentials: Uses Vault secrets (pgflow_auth_secret with fallback to supabase_service_role_key, supabase_project_id) or local fallbacks.
URL is built from project_id: https://{project_id}.supabase.co/functions/v1
Returns request_id from pg_net for each HTTP request made.';



CREATE OR REPLACE FUNCTION "pgflow"."fail_task"("run_id" "uuid", "step_slug" "text", "task_index" integer, "error_message" "text") RETURNS SETOF "pgflow"."step_tasks"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  v_run_failed boolean;
  v_step_failed boolean;
  v_step_skipped boolean;
  v_when_exhausted text;
  v_task_exhausted boolean;
  v_flow_slug_for_deps text;
  v_prev_step_status text;
  v_run_status text;
  v_flow_slug text;
  v_archived_queues int;
begin

IF EXISTS (SELECT 1 FROM pgflow.runs WHERE pgflow.runs.run_id = fail_task.run_id AND pgflow.runs.status = 'failed') THEN
  PERFORM pgflow._archive_task_message(fail_task.run_id, fail_task.step_slug, fail_task.task_index);

  RETURN QUERY SELECT * FROM pgflow.step_tasks
  WHERE pgflow.step_tasks.run_id = fail_task.run_id
    AND pgflow.step_tasks.step_slug = fail_task.step_slug
    AND pgflow.step_tasks.task_index = fail_task.task_index;
  RETURN;
END IF;

SELECT ss.status, r.status, r.flow_slug INTO v_prev_step_status, v_run_status, v_flow_slug
FROM pgflow.runs r
JOIN pgflow.step_states ss ON ss.run_id = r.run_id
WHERE ss.run_id = fail_task.run_id
  AND ss.step_slug = fail_task.step_slug
FOR UPDATE OF r, ss;

IF v_run_status = 'failed' THEN
  PERFORM pgflow._archive_task_message(fail_task.run_id, fail_task.step_slug, fail_task.task_index);

  RETURN QUERY SELECT * FROM pgflow.step_tasks
  WHERE pgflow.step_tasks.run_id = fail_task.run_id
    AND pgflow.step_tasks.step_slug = fail_task.step_slug
    AND pgflow.step_tasks.task_index = fail_task.task_index;
  RETURN;
END IF;

IF v_prev_step_status IS NOT NULL AND v_prev_step_status != 'started' THEN
  -- Archive the task message if present, through the task's stored queue
  -- snapshot (#650)
  PERFORM pgflow._archive_task_message(fail_task.run_id, fail_task.step_slug, fail_task.task_index);

  RETURN QUERY SELECT * FROM pgflow.step_tasks
  WHERE pgflow.step_tasks.run_id = fail_task.run_id
    AND pgflow.step_tasks.step_slug = fail_task.step_slug
    AND pgflow.step_tasks.task_index = fail_task.task_index;
  RETURN;
END IF;

WITH flow_info AS (
  SELECT r.flow_slug
  FROM pgflow.runs r
  WHERE r.run_id = fail_task.run_id
),
  config AS (
  SELECT
    COALESCE(s.opt_max_attempts, f.opt_max_attempts) AS opt_max_attempts,
    COALESCE(s.opt_base_delay, f.opt_base_delay) AS opt_base_delay,
    s.when_exhausted
  FROM pgflow.steps s
  JOIN pgflow.flows f ON f.flow_slug = s.flow_slug
  JOIN flow_info fi ON fi.flow_slug = s.flow_slug
  WHERE s.flow_slug = fi.flow_slug AND s.step_slug = fail_task.step_slug
),
fail_or_retry_task as (
  UPDATE pgflow.step_tasks as task
  SET
    status = CASE
      WHEN task.attempts_count < (SELECT opt_max_attempts FROM config) THEN 'queued'
      ELSE 'failed'
    END,
    failed_at = CASE
      WHEN task.attempts_count >= (SELECT opt_max_attempts FROM config) THEN now()
      ELSE NULL
    END,
    started_at = CASE
      WHEN task.attempts_count < (SELECT opt_max_attempts FROM config) THEN NULL
      ELSE task.started_at
    END,
    error_message = fail_task.error_message
  WHERE task.run_id = fail_task.run_id
    AND task.step_slug = fail_task.step_slug
    AND task.task_index = fail_task.task_index
    AND task.status = 'started'
  RETURNING *
),
 -- Determine if task exhausted retries and get when_exhausted mode
 task_status AS (
   SELECT
     (select status from fail_or_retry_task) AS new_task_status,
     (select when_exhausted from config) AS when_exhausted_mode,
    -- Task is exhausted when it's failed (no more retries)
    ((select status from fail_or_retry_task) = 'failed') AS is_exhausted
),
maybe_fail_step AS (
  UPDATE pgflow.step_states
  SET
     -- Status logic:
     -- - If task not exhausted (retrying): keep current status
     -- - If exhausted AND when_exhausted='fail': set to 'failed'
     -- - If exhausted AND when_exhausted IN ('skip', 'skip-cascade'): set to 'skipped'
     status = CASE
              WHEN NOT (select is_exhausted from task_status) THEN pgflow.step_states.status
              WHEN (select when_exhausted_mode from task_status) = 'fail' THEN 'failed'
              ELSE 'skipped'  -- skip or skip-cascade
              END,
    failed_at = CASE
                 WHEN (select is_exhausted from task_status) AND (select when_exhausted_mode from task_status) = 'fail' THEN now()
                 ELSE NULL
                 END,
    error_message = CASE
                    WHEN (select is_exhausted from task_status) THEN fail_task.error_message
                    ELSE NULL
                    END,
    skip_reason = CASE
                  WHEN (select is_exhausted from task_status) AND (select when_exhausted_mode from task_status) IN ('skip', 'skip-cascade') THEN 'handler_failed'
                  ELSE pgflow.step_states.skip_reason
                  END,
    skipped_at = CASE
                 WHEN (select is_exhausted from task_status) AND (select when_exhausted_mode from task_status) IN ('skip', 'skip-cascade') THEN now()
                 ELSE pgflow.step_states.skipped_at
                 END,
    -- Clear remaining_tasks when skipping (required by remaining_tasks_state_consistency constraint)
    remaining_tasks = CASE
                      WHEN (select is_exhausted from task_status) AND (select when_exhausted_mode from task_status) IN ('skip', 'skip-cascade') THEN NULL
                      ELSE pgflow.step_states.remaining_tasks
                      END
  FROM fail_or_retry_task
  WHERE pgflow.step_states.run_id = fail_task.run_id
    AND pgflow.step_states.step_slug = fail_task.step_slug
  RETURNING pgflow.step_states.*
),
run_update AS (
  -- Update run status: only fail when when_exhausted='fail' and step was failed
  UPDATE pgflow.runs
  SET status = CASE
               WHEN (select status from maybe_fail_step) = 'failed' THEN 'failed'
               ELSE status
               END,
      failed_at = CASE
                  WHEN (select status from maybe_fail_step) = 'failed' THEN now()
                  ELSE NULL
                  END,
      -- Decrement remaining_steps only on FIRST transition to skipped
      -- (not when step was already skipped and a second task fails)
      -- Uses PL/pgSQL variable captured before CTE chain
      remaining_steps = CASE
                        WHEN (select status from maybe_fail_step) = 'skipped'
                             AND v_prev_step_status != 'skipped'
                        THEN pgflow.runs.remaining_steps - 1
                        ELSE pgflow.runs.remaining_steps
                        END
  WHERE pgflow.runs.run_id = fail_task.run_id
  RETURNING pgflow.runs.status
)
SELECT
  COALESCE((SELECT status = 'failed' FROM run_update), false),
  COALESCE((SELECT status = 'failed' FROM maybe_fail_step), false),
  COALESCE((SELECT status = 'skipped' FROM maybe_fail_step), false),
  COALESCE((SELECT is_exhausted FROM task_status), false)
INTO v_run_failed, v_step_failed, v_step_skipped, v_task_exhausted;

 -- Capture when_exhausted mode for later skip handling
 SELECT s.when_exhausted INTO v_when_exhausted
 FROM pgflow.steps s
JOIN pgflow.runs r ON r.flow_slug = s.flow_slug
 WHERE r.run_id = fail_task.run_id
   AND s.step_slug = fail_task.step_slug;

IF v_task_exhausted AND v_step_failed THEN
  PERFORM realtime.send(
    jsonb_build_object(
      'event_type', 'step:failed',
      'run_id', fail_task.run_id,
      'step_slug', fail_task.step_slug,
      'status', 'failed',
      'error_message', fail_task.error_message,
      'failed_at', now()
    ),
    concat('step:', fail_task.step_slug, ':failed'),
    concat('pgflow:run:', fail_task.run_id),
    false
  );
END IF;

 IF v_task_exhausted AND v_step_skipped THEN
  -- Lock-order invariant: always lock/update step_tasks before PGMQ queue rows.
  -- requeue_stalled_tasks() uses the same order; archiving queue rows first
  -- deadlocks the two transactions against each other.
  -- Terminalize all still-active sibling task rows for the skipped step, then
  -- archive their messages batched per stored queue route (#650); the
  -- archive reads the terminalized rows through the CTE.
  WITH skipped_tasks AS (
    UPDATE pgflow.step_tasks AS task
    SET status = 'skipped'
    WHERE task.run_id = fail_task.run_id
      AND task.step_slug = fail_task.step_slug
      AND task.status IN ('queued', 'started')
    RETURNING task.message_id, task.queue_name
  ),
  archived_messages AS (
    SELECT pgmq.archive(
      st.queue_name,
      ARRAY_AGG(st.message_id)
    )
    FROM skipped_tasks st
    WHERE st.message_id IS NOT NULL
    GROUP BY st.queue_name
  )
  SELECT COUNT(*)::int INTO v_archived_queues
  FROM archived_messages;

  -- Send broadcast event for step skipped
  PERFORM realtime.send(
    jsonb_build_object(
      'event_type', 'step:skipped',
      'run_id', fail_task.run_id,
      'step_slug', fail_task.step_slug,
      'status', 'skipped',
      'skip_reason', 'handler_failed',
      'error_message', fail_task.error_message,
      'skipped_at', now()
    ),
    concat('step:', fail_task.step_slug, ':skipped'),
    concat('pgflow:run:', fail_task.run_id),
    false
  );

   -- For skip-cascade: cascade skip to all downstream dependents
   IF v_when_exhausted = 'skip-cascade' THEN
    PERFORM pgflow._cascade_force_skip_steps(fail_task.run_id, fail_task.step_slug, 'handler_failed');
  ELSE
    -- For plain 'skip': decrement remaining_deps on dependent steps
    -- (This mirrors the pattern in cascade_resolve_conditions.sql for when_unmet='skip')
    SELECT flow_slug INTO v_flow_slug_for_deps
    FROM pgflow.runs
    WHERE pgflow.runs.run_id = fail_task.run_id;

    UPDATE pgflow.step_states AS child_state
    SET remaining_deps = child_state.remaining_deps - 1,
        -- If child is a map step and this skipped step is its only dependency,
        -- set initial_tasks = 0 (skipped dep = empty array)
        initial_tasks = CASE
          WHEN child_step.step_type = 'map' AND child_step.deps_count = 1 THEN 0
          ELSE child_state.initial_tasks
        END
    FROM pgflow.deps AS dep
    JOIN pgflow.steps AS child_step ON child_step.flow_slug = dep.flow_slug AND child_step.step_slug = dep.step_slug
    WHERE child_state.run_id = fail_task.run_id
      AND dep.flow_slug = v_flow_slug_for_deps
      AND dep.dep_slug = fail_task.step_slug
      AND child_state.step_slug = dep.step_slug;

    -- Evaluate conditions on newly-ready dependent steps
    -- This must happen before cascade_complete_taskless_steps so that
    -- skipped steps can set initial_tasks=0 for their map dependents
    IF NOT pgflow.cascade_resolve_conditions(fail_task.run_id) THEN
      -- Run was failed due to a condition with when_unmet='fail'
      -- Archive the failed task's message before returning
      PERFORM pgflow._archive_task_message(fail_task.run_id, fail_task.step_slug, fail_task.task_index);
      -- Return the task row (API contract)
      RETURN QUERY SELECT * FROM pgflow.step_tasks
      WHERE pgflow.step_tasks.run_id = fail_task.run_id
        AND pgflow.step_tasks.step_slug = fail_task.step_slug
        AND pgflow.step_tasks.task_index = fail_task.task_index;
      RETURN;
    END IF;

    -- Auto-complete taskless steps (e.g., map steps with initial_tasks=0 from skipped dep)
    PERFORM pgflow.cascade_complete_taskless_steps(fail_task.run_id);

    -- Start steps that became ready after condition resolution and taskless completion
    PERFORM pgflow.start_ready_steps(fail_task.run_id);
  END IF;

  -- Try to complete the run (remaining_steps may now be 0)
  PERFORM pgflow.maybe_complete_run(fail_task.run_id);
END IF;

IF v_run_failed THEN
  DECLARE
    v_flow_slug text;
  BEGIN
    SELECT flow_slug INTO v_flow_slug FROM pgflow.runs WHERE pgflow.runs.run_id = fail_task.run_id;

    PERFORM realtime.send(
      jsonb_build_object(
        'event_type', 'run:failed',
        'run_id', fail_task.run_id,
        'flow_slug', v_flow_slug,
        'status', 'failed',
        'error_message', fail_task.error_message,
        'failed_at', now()
      ),
      'run:failed',
      concat('pgflow:run:', fail_task.run_id),
      false
    );
  END;
END IF;

IF v_run_failed THEN
  WITH cancelled_tasks AS (
    UPDATE pgflow.step_tasks AS task
    SET status = 'cancelled'
    WHERE task.run_id = fail_task.run_id
      AND task.status IN ('queued', 'started')
    RETURNING task.message_id, task.queue_name
  ),
  archived_messages AS (
    SELECT pgmq.archive(
      ct.queue_name,
      ARRAY_AGG(ct.message_id)
    )
    FROM cancelled_tasks ct
    WHERE ct.message_id IS NOT NULL
    GROUP BY ct.queue_name
  )
  SELECT COUNT(*)::int INTO v_archived_queues
  FROM archived_messages;
END IF;

PERFORM (
  WITH retry_config AS (
    SELECT
      COALESCE(s.opt_base_delay, f.opt_base_delay) AS base_delay
    FROM pgflow.steps s
    JOIN pgflow.flows f ON f.flow_slug = s.flow_slug
    JOIN pgflow.runs r ON r.flow_slug = f.flow_slug
    WHERE r.run_id = fail_task.run_id
      AND s.step_slug = fail_task.step_slug
  ),
  queued_tasks AS (
    SELECT
      st.queue_name,
      st.message_id,
      pgflow.calculate_retry_delay((SELECT base_delay FROM retry_config), st.attempts_count) AS calculated_delay
    FROM pgflow.step_tasks st
    JOIN pgflow.runs r ON st.run_id = r.run_id
    WHERE st.run_id = fail_task.run_id
      AND st.step_slug = fail_task.step_slug
      AND st.task_index = fail_task.task_index
      AND st.status = 'queued'
  )
  SELECT pgmq.set_vt(
    qt.queue_name,
    qt.message_id,
    qt.calculated_delay
  )
  FROM queued_tasks qt
  WHERE EXISTS (SELECT 1 FROM queued_tasks)
);

PERFORM pgmq.archive(st.queue_name, ARRAY_AGG(st.message_id))
FROM pgflow.step_tasks st
WHERE st.run_id = fail_task.run_id
  AND st.step_slug = fail_task.step_slug
  AND st.task_index = fail_task.task_index
  AND st.status = 'failed'
  AND st.message_id IS NOT NULL
GROUP BY st.queue_name
HAVING COUNT(st.message_id) > 0;

return query select *
from pgflow.step_tasks st
where st.run_id = fail_task.run_id
  and st.step_slug = fail_task.step_slug
  and st.task_index = fail_task.task_index;

end;
$$;


ALTER FUNCTION "pgflow"."fail_task"("run_id" "uuid", "step_slug" "text", "task_index" integer, "error_message" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."get_run_with_states"("run_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" SECURITY DEFINER
    AS $$
SELECT jsonb_build_object(
    'run', to_jsonb(r),
    'steps', COALESCE(jsonb_agg(to_jsonb(s)) FILTER (WHERE s.run_id IS NOT NULL), '[]'::jsonb)
  )
  FROM pgflow.runs r
  LEFT JOIN pgflow.step_states s ON s.run_id = r.run_id
  WHERE r.run_id = get_run_with_states.run_id
  GROUP BY r.run_id;
$$;


ALTER FUNCTION "pgflow"."get_run_with_states"("run_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."is_local"() RETURNS boolean
    LANGUAGE "sql" STABLE PARALLEL SAFE
    SET "search_path" TO ''
    AS $$
select coalesce(
    current_setting('app.settings.jwt_secret', true)
      = 'super-secret-jwt-token-with-at-least-32-characters-long',
    false
  )
$$;


ALTER FUNCTION "pgflow"."is_local"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."mark_worker_stopped"("worker_id" "uuid") RETURNS "void"
    LANGUAGE "sql"
    AS $$
update pgflow.workers
  set stopped_at = clock_timestamp()
  where workers.worker_id = mark_worker_stopped.worker_id;
$$;


ALTER FUNCTION "pgflow"."mark_worker_stopped"("worker_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "pgflow"."mark_worker_stopped"("worker_id" "uuid") IS 'Marks a worker as stopped for graceful shutdown. Called by workers on beforeunload.';



CREATE OR REPLACE FUNCTION "pgflow"."maybe_complete_run"("run_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  v_completed_run pgflow.runs%ROWTYPE;
begin
  -- ==========================================
  -- CHECK AND COMPLETE RUN IF FINISHED
  -- ==========================================
  -- ---------- Complete run if all steps done ----------
  UPDATE pgflow.runs
  SET
    status = 'completed',
    completed_at = now(),
    -- Gather outputs from leaf steps (already stored in step_states.output by writers)
    output = (
      -- Leaf steps = steps with no dependents
      SELECT jsonb_object_agg(
        leaf_state.step_slug,
        leaf_state.output  -- Already aggregated by writers
      )
      FROM pgflow.step_states leaf_state
      WHERE leaf_state.run_id = maybe_complete_run.run_id
        AND leaf_state.status = 'completed'
        AND NOT EXISTS (
          SELECT 1
          FROM pgflow.deps dep
          WHERE dep.flow_slug = leaf_state.flow_slug
            AND dep.dep_slug = leaf_state.step_slug
        )
    )
  WHERE pgflow.runs.run_id = maybe_complete_run.run_id
    AND pgflow.runs.remaining_steps = 0
    AND pgflow.runs.status != 'completed'
  RETURNING * INTO v_completed_run;

  -- ==========================================
  -- BROADCAST COMPLETION EVENT
  -- ==========================================
  IF v_completed_run.run_id IS NOT NULL THEN
    PERFORM realtime.send(
      jsonb_build_object(
        'event_type', 'run:completed',
        'run_id', v_completed_run.run_id,
        'flow_slug', v_completed_run.flow_slug,
        'status', 'completed',
        'output', v_completed_run.output,
        'completed_at', v_completed_run.completed_at
      ),
      'run:completed',
      concat('pgflow:run:', v_completed_run.run_id),
      false
    );
  END IF;
end;
$$;


ALTER FUNCTION "pgflow"."maybe_complete_run"("run_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."poll_for_tasks"("queue_name" "text", "vt" integer, "qty" integer, "max_poll_seconds" integer DEFAULT 5, "poll_interval_ms" integer DEFAULT 100) RETURNS SETOF "pgflow"."step_task_record"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  -- DEPRECATED: This function is deprecated and will be removed in a future version.
  -- Please update pgflow to use the new two-phase polling approach.
  -- Run 'npx pgflow install' to update your installation.
  raise notice 'DEPRECATED: poll_for_tasks is deprecated and will be removed. Please update pgflow via "npx pgflow install".';

  -- Return empty set - no tasks will be processed
  return;
end;
$$;


ALTER FUNCTION "pgflow"."poll_for_tasks"("queue_name" "text", "vt" integer, "qty" integer, "max_poll_seconds" integer, "poll_interval_ms" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."prune_data_older_than"("retention_interval" interval) RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'pgflow', 'pgmq', 'pg_temp'
    AS $_$
declare
  cutoff_timestamp timestamptz := now() - retention_interval;
  task_record record;
  route_record record;
  archive_table text;
  dynamic_sql text;
begin
  delete from pgflow.workers
  where last_heartbeat_at < cutoff_timestamp;

  for task_record in
    select
      st.queue_name,
      array_agg(st.message_id) filter (where st.message_id is not null) as message_ids
    from pgflow.runs r
    join pgflow.step_tasks st on st.run_id = r.run_id
    where (
      (r.completed_at is not null and r.completed_at < cutoff_timestamp) or
      (r.failed_at is not null and r.failed_at < cutoff_timestamp)
    )
    group by st.queue_name
  loop
    if task_record.message_ids is not null and array_length(task_record.message_ids, 1) > 0 then
      perform pgmq.delete(
        task_record.queue_name,
        task_record.message_ids
      );
    end if;
  end loop;

  delete from pgflow.step_tasks
  where run_id in (
    select run_id from pgflow.runs
    where (
      (completed_at is not null and completed_at < cutoff_timestamp) or
      (failed_at is not null and failed_at < cutoff_timestamp)
    )
  );

  delete from pgflow.step_states
  where run_id in (
    select run_id from pgflow.runs
    where (
      (completed_at is not null and completed_at < cutoff_timestamp) or
      (failed_at is not null and failed_at < cutoff_timestamp)
    )
  );

  delete from pgflow.runs
  where (
    (completed_at is not null and completed_at < cutoff_timestamp) or
    (failed_at is not null and failed_at < cutoff_timestamp)
  );

  for route_record in
    select distinct queue_name from (
      select queue_name from pgflow.steps
      union
      select lower(flow_slug) from pgflow.flows where queue_mode = 'flow'
    ) routes
  loop
    archive_table := pgmq.format_table_name(
      route_record.queue_name,
      'a'
    );

    if exists (
      select 1 from information_schema.tables
      where table_schema = 'pgmq' and table_name = archive_table
    ) then
      dynamic_sql := format('
        delete from pgmq.%I
        where archived_at < $1
      ', archive_table);

      execute dynamic_sql using cutoff_timestamp;
    end if;
  end loop;
end
$_$;


ALTER FUNCTION "pgflow"."prune_data_older_than"("retention_interval" interval) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."requeue_stalled_tasks"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  result_count int := 0;
  max_requeues constant int := 3;
begin
  -- Find and requeue stalled tasks (where started_at > effective timeout + 30s buffer)
  -- Tasks with requeued_count >= max_requeues will have their message archived
  -- but status left as 'started' for easy identification via requeued_count column
  -- Eligibility requires the parent run AND parent step to still be 'started':
  -- stale rows on failed runs or terminal steps must not be revived (#645).
  with stalled_tasks as (
    select
      st.run_id,
      st.step_slug,
      st.task_index,
      st.message_id,
      st.queue_name,
      r.flow_slug,
      st.requeued_count
    from pgflow.step_tasks st
    join pgflow.runs r on r.run_id = st.run_id
    join pgflow.step_states ss on ss.run_id = st.run_id and ss.step_slug = st.step_slug
    join pgflow.flows f on f.flow_slug = r.flow_slug
    join pgflow.steps s on s.flow_slug = r.flow_slug and s.step_slug = st.step_slug
    where st.status = 'started'
      and r.status = 'started'
      and ss.status = 'started'
      and st.permanently_stalled_at is null
      and st.started_at < now()
        - (coalesce(s.opt_timeout, f.opt_timeout) * interval '1 second')
        - interval '30 seconds'
    for update of st skip locked
  ),
  -- Separate tasks that can be requeued from those that exceeded max requeues
  to_requeue as (
    select * from stalled_tasks where requeued_count < max_requeues
  ),
  to_archive as (
    select * from stalled_tasks where requeued_count >= max_requeues
  ),
  -- Update tasks that will be requeued
  requeued as (
    update pgflow.step_tasks st
    set
      status = 'queued',
      started_at = null,
      last_worker_id = null,
      requeued_count = st.requeued_count + 1,
      last_requeued_at = now()
    from to_requeue tr
    where st.run_id = tr.run_id
      and st.step_slug = tr.step_slug
      and st.task_index = tr.task_index
    returning tr.queue_name as queue_name, tr.message_id
  ),
  -- Make requeued messages visible immediately (batched per queue, through
  -- the tasks' stored queue snapshots #650; PGMQ message operations
  -- normalize names themselves)
  visibility_reset as (
    select pgflow.set_vt_batch(
      r.queue_name,
      array_agg(r.message_id),
      array_agg(0)  -- all offsets are 0 (immediate visibility)
    )
    from requeued r
    where r.message_id is not null
    group by r.queue_name
  ),
  -- Mark tasks as permanently stalled before archiving
  mark_permanently_stalled as (
    update pgflow.step_tasks st
    set permanently_stalled_at = now()
    from to_archive ta
    where st.run_id = ta.run_id
      and st.step_slug = ta.step_slug
      and st.task_index = ta.task_index
    returning st.run_id
  ),
  -- Archive messages for tasks that exceeded max requeues (batched per queue)
  archived as (
    select pgmq.archive(
      ta.queue_name,
      array_agg(ta.message_id)
    )
    from to_archive ta
    where ta.message_id is not null
    group by ta.queue_name
  ),
  -- Force execution of visibility_reset CTE
  _vr as (select count(*) from visibility_reset),
  -- Force execution of mark_permanently_stalled CTE
  _mps as (select count(*) from mark_permanently_stalled),
  -- Force execution of archived CTE
  _ar as (select count(*) from archived)
  select count(*) into result_count
  from requeued, _vr, _mps, _ar;

  return result_count;
end;
$$;


ALTER FUNCTION "pgflow"."requeue_stalled_tasks"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."set_vt_batch"("queue_name" "text", "msg_ids" bigint[], "vt_offsets" integer[]) RETURNS TABLE("msg_id" bigint, "read_ct" integer, "enqueued_at" timestamp with time zone, "vt" timestamp with time zone, "message" "jsonb", "headers" "jsonb")
    LANGUAGE "plpgsql"
    AS $_$
DECLARE
    qtable TEXT := pgmq.format_table_name(queue_name, 'q');
    sql    TEXT;
BEGIN
    /* ---------- safety checks ---------------------------------------------------- */
    IF msg_ids IS NULL OR vt_offsets IS NULL OR array_length(msg_ids, 1) = 0 THEN
        RETURN;                    -- nothing to do, return empty set
    END IF;

    IF array_length(msg_ids, 1) IS DISTINCT FROM array_length(vt_offsets, 1) THEN
        RAISE EXCEPTION
          'msg_ids length (%) must equal vt_offsets length (%)',
          array_length(msg_ids, 1), array_length(vt_offsets, 1);
    END IF;

    /* ---------- dynamic statement ------------------------------------------------ */
    /* One UPDATE joins with the unnested arrays */
    sql := format(
        $FMT$
        WITH input (msg_id, vt_offset) AS (
            SELECT  unnest($1)::bigint
                 ,  unnest($2)::int
        )
        UPDATE pgmq.%I q
        SET    vt      = clock_timestamp() + make_interval(secs => input.vt_offset),
               read_ct = read_ct     -- no change, but keeps RETURNING list aligned
        FROM   input
        WHERE  q.msg_id = input.msg_id
        RETURNING q.msg_id,
                  q.read_ct,
                  q.enqueued_at,
                  q.vt,
                  q.message,
                  q.headers
        $FMT$,
        qtable
    );

    RETURN QUERY EXECUTE sql USING msg_ids, vt_offsets;
END;
$_$;


ALTER FUNCTION "pgflow"."set_vt_batch"("queue_name" "text", "msg_ids" bigint[], "vt_offsets" integer[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."setup_ensure_workers_cron"("cron_interval" "text" DEFAULT '1 second'::"text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pgflow', 'cron', 'pg_temp'
    AS $$
declare
  ensure_workers_job_id bigint;
  cleanup_job_id bigint;
begin
  -- Remove existing jobs if they exist (ignore errors if not found)
  begin
    perform cron.unschedule('pgflow_ensure_workers');
  exception when others then
    -- Job doesn't exist, continue
  end;

  begin
    perform cron.unschedule('pgflow_cleanup_logs');
  exception when others then
    -- Job doesn't exist, continue
  end;

  -- Schedule ensure_workers job with the specified interval
  ensure_workers_job_id := cron.schedule(
    job_name => 'pgflow_ensure_workers',
    schedule => setup_ensure_workers_cron.cron_interval,
    command => 'select pgflow.ensure_workers()'
  );

  -- Schedule cleanup job to run hourly
  cleanup_job_id := cron.schedule(
    job_name => 'pgflow_cleanup_logs',
    schedule => '0 * * * *',
    command => 'select pgflow.cleanup_ensure_workers_logs()'
  );

  return format(
    'Scheduled pgflow_ensure_workers (every %s, job_id=%s) and pgflow_cleanup_logs (hourly, job_id=%s)',
    setup_ensure_workers_cron.cron_interval,
    ensure_workers_job_id,
    cleanup_job_id
  );
end;
$$;


ALTER FUNCTION "pgflow"."setup_ensure_workers_cron"("cron_interval" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "pgflow"."setup_ensure_workers_cron"("cron_interval" "text") IS 'Sets up cron jobs for worker management.
Schedules pgflow_ensure_workers at the specified cron_interval (default: 1 second) to keep workers running.
Schedules pgflow_cleanup_logs hourly to clean up old cron job logs.
Replaces existing jobs if they exist (idempotent).
Returns a confirmation message with job IDs.';



CREATE OR REPLACE FUNCTION "pgflow"."setup_requeue_stalled_tasks_cron"("cron_interval" "text" DEFAULT '15 seconds'::"text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pgflow', 'cron', 'pg_temp'
    AS $$
declare
  job_id bigint;
begin
  -- Remove existing job if any
  begin
    perform cron.unschedule('pgflow_requeue_stalled_tasks');
  exception
    when others then null;
  end;

  -- Schedule the new job
  job_id := cron.schedule(
    job_name => 'pgflow_requeue_stalled_tasks',
    schedule => setup_requeue_stalled_tasks_cron.cron_interval,
    command => 'select pgflow.requeue_stalled_tasks()'
  );

  return format('Scheduled pgflow_requeue_stalled_tasks (every %s, job_id=%s)', 
    setup_requeue_stalled_tasks_cron.cron_interval, job_id);
end;
$$;


ALTER FUNCTION "pgflow"."setup_requeue_stalled_tasks_cron"("cron_interval" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "pgflow"."setup_requeue_stalled_tasks_cron"("cron_interval" "text") IS 'Sets up cron job to automatically requeue stalled tasks.
Schedules pgflow_requeue_stalled_tasks at the specified cron_interval (default: 15 seconds).
Replaces existing job if it exists (idempotent).
Returns a confirmation message with job ID.';



CREATE TABLE IF NOT EXISTS "pgflow"."runs" (
    "run_id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "flow_slug" "text" NOT NULL,
    "status" "text" DEFAULT 'started'::"text" NOT NULL,
    "input" "jsonb" NOT NULL,
    "output" "jsonb",
    "remaining_steps" integer DEFAULT 0 NOT NULL,
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    "failed_at" timestamp with time zone,
    CONSTRAINT "completed_at_is_after_started_at" CHECK ((("completed_at" IS NULL) OR ("completed_at" >= "started_at"))),
    CONSTRAINT "completed_at_or_failed_at" CHECK ((NOT (("completed_at" IS NOT NULL) AND ("failed_at" IS NOT NULL)))),
    CONSTRAINT "failed_at_is_after_started_at" CHECK ((("failed_at" IS NULL) OR ("failed_at" >= "started_at"))),
    CONSTRAINT "runs_remaining_steps_check" CHECK (("remaining_steps" >= 0)),
    CONSTRAINT "status_is_valid" CHECK (("status" = ANY (ARRAY['started'::"text", 'failed'::"text", 'completed'::"text"])))
);


ALTER TABLE "pgflow"."runs" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."start_flow"("flow_slug" "text", "input" "jsonb", "run_id" "uuid" DEFAULT NULL::"uuid") RETURNS SETOF "pgflow"."runs"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  v_created_run pgflow.runs%ROWTYPE;
  v_root_map_count int;
begin

WITH root_maps AS (
  SELECT step_slug
  FROM pgflow.steps
  WHERE steps.flow_slug = start_flow.flow_slug
    AND steps.step_type = 'map'
    AND steps.deps_count = 0
)
SELECT COUNT(*) INTO v_root_map_count FROM root_maps;

IF v_root_map_count > 0 THEN
  -- First check for NULL (should be caught by NOT NULL constraint, but be defensive)
  IF start_flow.input IS NULL THEN
    RAISE EXCEPTION 'Flow % has root map steps but input is NULL', start_flow.flow_slug;
  END IF;
  
  -- Then check if it's not an array
  IF jsonb_typeof(start_flow.input) != 'array' THEN
    RAISE EXCEPTION 'Flow % has root map steps but input is not an array (got %)', 
      start_flow.flow_slug, jsonb_typeof(start_flow.input);
  END IF;
END IF;

WITH
  -- ---------- Gather flow metadata ----------
  flow_steps AS (
    SELECT steps.flow_slug, steps.step_slug, steps.step_type, steps.deps_count
    FROM pgflow.steps
    WHERE steps.flow_slug = start_flow.flow_slug
  ),
  -- ---------- Create run record ----------
  created_run AS (
    INSERT INTO pgflow.runs (run_id, flow_slug, input, remaining_steps)
    VALUES (
      COALESCE(start_flow.run_id, gen_random_uuid()),
      start_flow.flow_slug,
      start_flow.input,
      (SELECT count(*) FROM flow_steps)
    )
    RETURNING *
  ),
  -- ---------- Create step states ----------
  -- Sets initial_tasks: known for root maps, NULL for dependent maps
  created_step_states AS (
    INSERT INTO pgflow.step_states (flow_slug, run_id, step_slug, remaining_deps, initial_tasks)
    SELECT
      fs.flow_slug,
      (SELECT created_run.run_id FROM created_run),
      fs.step_slug,
      fs.deps_count,
      -- Updated logic for initial_tasks:
      CASE
        WHEN fs.step_type = 'map' AND fs.deps_count = 0 THEN
          -- Root map: get array length from input
          CASE
            WHEN jsonb_typeof(start_flow.input) = 'array' THEN
              jsonb_array_length(start_flow.input)
            ELSE
              1
          END
        WHEN fs.step_type = 'map' AND fs.deps_count > 0 THEN
          -- Dependent map: unknown until dependencies complete
          NULL
        ELSE
          -- Single steps: always 1 task
          1
      END
    FROM flow_steps fs
  )
SELECT * FROM created_run INTO v_created_run;


PERFORM realtime.send(
  jsonb_build_object(
    'event_type', 'run:started',
    'run_id', v_created_run.run_id,
    'flow_slug', v_created_run.flow_slug,
    'input', v_created_run.input,
    'status', 'started',
    'remaining_steps', v_created_run.remaining_steps,
    'started_at', v_created_run.started_at
  ),
  'run:started',
  concat('pgflow:run:', v_created_run.run_id),
  false
);

IF NOT pgflow.cascade_resolve_conditions(v_created_run.run_id) THEN
  -- Run was failed due to a condition with when_unmet='fail'
  RETURN QUERY SELECT * FROM pgflow.runs where pgflow.runs.run_id = v_created_run.run_id;
  RETURN;
END IF;

PERFORM pgflow.cascade_complete_taskless_steps(v_created_run.run_id);

PERFORM pgflow.start_ready_steps(v_created_run.run_id);

PERFORM pgflow.maybe_complete_run(v_created_run.run_id);

RETURN QUERY SELECT * FROM pgflow.runs where pgflow.runs.run_id = v_created_run.run_id;

end;
$$;


ALTER FUNCTION "pgflow"."start_flow"("flow_slug" "text", "input" "jsonb", "run_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."start_flow_with_states"("flow_slug" "text", "input" "jsonb", "run_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
  v_run_id UUID;
BEGIN
  -- Start the flow using existing function
  SELECT r.run_id INTO v_run_id FROM pgflow.start_flow(
    start_flow_with_states.flow_slug,
    start_flow_with_states.input,
    start_flow_with_states.run_id
  ) AS r LIMIT 1;

  -- Use get_run_with_states to return the complete state
  RETURN pgflow.get_run_with_states(v_run_id);
END;
$$;


ALTER FUNCTION "pgflow"."start_flow_with_states"("flow_slug" "text", "input" "jsonb", "run_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."start_ready_steps"("run_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
IF EXISTS (
  SELECT 1 FROM pgflow.runs
  WHERE pgflow.runs.run_id = start_ready_steps.run_id
    AND pgflow.runs.status IN ('failed', 'completed')
) THEN
  RETURN;
END IF;

WITH
ready_steps AS (
  SELECT *
  FROM pgflow.step_states AS step_state
  WHERE step_state.run_id = start_ready_steps.run_id
    AND step_state.status = 'created'
    AND step_state.remaining_deps = 0
    AND step_state.initial_tasks IS NOT NULL  -- Cannot start with unknown count
    AND step_state.initial_tasks > 0  -- Don't start taskless steps (handled by cascade_complete_taskless_steps)
  ORDER BY step_state.step_slug
  FOR UPDATE
),
started_step_states AS (
  UPDATE pgflow.step_states
  SET status = 'started',
      started_at = now(),
      remaining_tasks = ready_steps.initial_tasks  -- Copy initial_tasks to remaining_tasks when starting
  FROM ready_steps
  WHERE pgflow.step_states.run_id = start_ready_steps.run_id
    AND pgflow.step_states.step_slug = ready_steps.step_slug
  RETURNING pgflow.step_states.*,
    -- Broadcast step:started event atomically with the UPDATE
    -- Using RETURNING ensures this executes during row processing
    -- and cannot be optimized away by the query planner
    realtime.send(
      jsonb_build_object(
        'event_type', 'step:started',
        'run_id', pgflow.step_states.run_id,
        'step_slug', pgflow.step_states.step_slug,
        'status', 'started',
        'started_at', pgflow.step_states.started_at,
        'remaining_tasks', pgflow.step_states.remaining_tasks,
        'remaining_deps', pgflow.step_states.remaining_deps
      ),
      concat('step:', pgflow.step_states.step_slug, ':started'),
      concat('pgflow:run:', pgflow.step_states.run_id),
      false
    ) as _broadcast_result  -- Prefix with _ to indicate internal use only
),

message_batches AS (
  SELECT
    started_step.flow_slug,
    started_step.run_id,
    started_step.step_slug,
    step.queue_name,
    COALESCE(step.opt_start_delay, 0) as delay,
    array_agg(
      jsonb_build_object(
        'flow_slug', started_step.flow_slug,
        'run_id', started_step.run_id,
        'step_slug', started_step.step_slug,
        'task_index', task_idx.task_index
      ) ORDER BY task_idx.task_index
    ) AS messages,
    array_agg(task_idx.task_index ORDER BY task_idx.task_index) AS task_indices
  FROM started_step_states AS started_step
  JOIN pgflow.steps AS step
    ON step.flow_slug = started_step.flow_slug
    AND step.step_slug = started_step.step_slug
  -- Generate task indices from 0 to initial_tasks-1
  CROSS JOIN LATERAL generate_series(0, started_step.initial_tasks - 1) AS task_idx(task_index)
  GROUP BY started_step.flow_slug, started_step.run_id, started_step.step_slug, step.queue_name, step.opt_start_delay
),
sent_messages AS (
  SELECT
    mb.flow_slug,
    mb.run_id,
    mb.step_slug,
    mb.queue_name,
    task_indices.task_index,
    msg_ids.msg_id
  FROM message_batches mb
  CROSS JOIN LATERAL unnest(mb.task_indices) WITH ORDINALITY AS task_indices(task_index, idx_ord)
  CROSS JOIN LATERAL pgmq.send_batch(
    mb.queue_name,
    mb.messages,
    mb.delay
  ) WITH ORDINALITY AS msg_ids(msg_id, msg_ord)
  WHERE task_indices.idx_ord = msg_ids.msg_ord
)

INSERT INTO pgflow.step_tasks (flow_slug, run_id, step_slug, queue_name, task_index, message_id)
SELECT
  sent_messages.flow_slug,
  sent_messages.run_id,
  sent_messages.step_slug,
  sent_messages.queue_name,
  sent_messages.task_index,
  sent_messages.msg_id
FROM sent_messages;

END;
$$;


ALTER FUNCTION "pgflow"."start_ready_steps"("run_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."start_tasks"("flow_slug" "text", "msg_ids" bigint[], "worker_id" "uuid", "queue_name" "text", "step_slug" "text" DEFAULT NULL::"text") RETURNS SETOF "pgflow"."step_task_record"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    SET "plan_cache_mode" TO 'force_custom_plan'
    AS $$
DECLARE
  v_queue_mode text;
  v_route_exists boolean;
BEGIN
  -- One combined pre-claim probe (#651): the queue mode and, in step mode,
  -- whether the exact (flow_slug, step_slug, queue_name) route persists.
  -- Keeping this to a single statement avoids an extra lookup on the claim
  -- hot path without weakening the exact-selector checks below; in flow
  -- mode with no selector the route EXISTS() is not evaluated at all.
  SELECT flow.queue_mode, EXISTS (
    SELECT 1
    FROM pgflow.steps AS s
    WHERE s.flow_slug = start_tasks.flow_slug
      AND s.step_slug = start_tasks.step_slug
      AND s.queue_name = start_tasks.queue_name
  )
  INTO v_queue_mode, v_route_exists
  FROM pgflow.flows AS flow
  WHERE flow.flow_slug = start_tasks.flow_slug;

  IF v_queue_mode IS NULL THEN
    -- Unknown flow: nothing claimable (preserves the empty-result behavior)
    RETURN;
  END IF;

  IF v_queue_mode = 'step' THEN
    IF start_tasks.step_slug IS NULL THEN
      RAISE EXCEPTION
        'Flow "%" uses per-step queues: an exact step_slug is required to claim tasks.',
        start_tasks.flow_slug
        USING detail = format(
          'Queue "%s" is a private step queue; a claim without a step selector could mix steps.',
          start_tasks.queue_name
        ),
        hint = 'Pass the exact step_slug of the polled step; direct SQL cannot obtain flow-wide claims in step mode.';
    END IF;

    IF NOT v_route_exists THEN
      RAISE EXCEPTION
        'Step "%" does not route to queue "%" in flow "%".',
        start_tasks.step_slug, start_tasks.queue_name, start_tasks.flow_slug
        USING detail = 'The step selector must match a persisted step route (flow_slug, step_slug, queue_name) exactly.',
        hint = 'Poll the queue recorded for this step and pass its exact canonical name and spelling.';
    END IF;
  ELSIF start_tasks.step_slug IS NOT NULL THEN
    RAISE EXCEPTION
      'Flow "%" uses the default flow queue: a step selector is not allowed.',
      start_tasks.flow_slug
      USING detail = format(
        'Step "%s" was supplied, but flow queue mode has no per-step queues.',
        start_tasks.step_slug
      ),
      hint = 'Omit step_slug to claim flow-wide tasks.';
  END IF;

  RETURN QUERY
  with task_candidates as (
    select
      task.flow_slug,
      task.run_id,
      task.step_slug,
      task.task_index,
      task.message_id
    from pgflow.step_tasks as task
    join pgflow.runs r on r.run_id = task.run_id
    where task.flow_slug = start_tasks.flow_slug
      and task.queue_name = start_tasks.queue_name
      and (start_tasks.step_slug IS NULL OR task.step_slug = start_tasks.step_slug)
      and task.message_id = any(msg_ids)
      and task.status = 'queued'
      and r.status = 'started'
      and exists (
        select 1
        from pgflow.step_states ss
        where ss.run_id = task.run_id
          and ss.step_slug = task.step_slug
          and ss.status = 'started'
      )
  ),
  -- Claim rows with a guarded update and return only what was actually
  -- claimed. A concurrent skip can win the row lock between the candidate
  -- select and this update; the status = 'queued' recheck then claims nothing,
  -- so no stale candidate row must escape to the worker (#638).
  tasks as (
    update pgflow.step_tasks
    set
      attempts_count = attempts_count + 1,
      status = 'started',
      started_at = now(),
      last_worker_id = worker_id
    from task_candidates as candidate
    where step_tasks.message_id = candidate.message_id
      and step_tasks.flow_slug = candidate.flow_slug
      and step_tasks.queue_name = start_tasks.queue_name
      and step_tasks.status = 'queued'
    returning
      step_tasks.flow_slug,
      step_tasks.run_id,
      step_tasks.step_slug,
      step_tasks.task_index,
      step_tasks.message_id
  ),
  runs as (
    select
      r.run_id,
      r.input
    from pgflow.runs r
    where r.run_id in (select run_id from tasks)
  ),
  deps as (
    select
      st.run_id,
      st.step_slug,
      dep.dep_slug,
      -- Read output directly from step_states (already aggregated by writers)
      dep_state.output as dep_output
    from tasks st
    join pgflow.deps dep on dep.flow_slug = st.flow_slug and dep.step_slug = st.step_slug
    join pgflow.step_states dep_state on
      dep_state.run_id = st.run_id and
      dep_state.step_slug = dep.dep_slug and
      dep_state.status = 'completed'  -- Only include completed deps (not skipped)
  ),
  deps_outputs as (
    select
      d.run_id,
      d.step_slug,
      jsonb_object_agg(d.dep_slug, d.dep_output) as deps_output,
      count(*) as dep_count
    from deps d
    group by d.run_id, d.step_slug
  ),
  timeouts as (
    select
      task.message_id,
      task.flow_slug,
      coalesce(step.opt_timeout, flow.opt_timeout) + 2 as vt_delay
    from tasks task
    join pgflow.flows flow on flow.flow_slug = task.flow_slug
    join pgflow.steps step on step.flow_slug = task.flow_slug and step.step_slug = task.step_slug
  ),
  -- Batch update visibility timeouts for all messages.
  -- The final statement must force this CTE to run: an unreferenced SELECT
  -- CTE is not guaranteed to execute, which would leave a claimed task with
  -- only the shorter initial PGMQ read visibility (#656).
  visibility_reset as (
    select pgflow.set_vt_batch(
      start_tasks.queue_name,
      array_agg(t.message_id order by t.message_id),
      array_agg(t.vt_delay order by t.message_id)
    )
    from timeouts t
  ),
  -- Force execution of the visibility_reset CTE (same pattern as
  -- requeue_stalled_tasks) and guard completeness: set_vt_batch updates
  -- only queue rows it finds, so fewer returned rows than claimed tasks
  -- means a visibility extension did not run (#656). SQL functions cannot
  -- RAISE, so the mismatch branch casts a descriptive message to int4:
  -- the cast error fails the whole statement, rolling back the task
  -- transition and attempt increment, and returns nothing.
  _vr as (
    select case
      when updated.updated_count = claimed.claimed_count then updated.updated_count
      else format(
          'start_tasks(): visibility updated %s of %s claimed messages',
          updated.updated_count,
          claimed.claimed_count
        )::int4
    end as visibility_updates
    from (select count(*) as updated_count from visibility_reset) as updated
    cross join (select count(*) as claimed_count from tasks) as claimed
  )
  select
    st.flow_slug,
    st.run_id,
    st.step_slug,
    -- ==========================================
    -- INPUT CONSTRUCTION LOGIC
    -- ==========================================
    -- This nested CASE statement determines how to construct the input
    -- for each task based on the step type (map vs non-map).
    --
    -- The fundamental difference:
    -- - Map steps: Receive RAW array elements (e.g., just 42 or "hello")
    -- - Non-map steps: Receive structured objects with named keys
    --                  (e.g., {"run": {...}, "dependency1": {...}})
    -- ==========================================
    CASE
      -- -------------------- MAP STEPS --------------------
      -- Map steps process arrays element-by-element.
      -- Each task receives ONE element from the array at its task_index position.
      WHEN step.step_type = 'map' THEN
        -- Map steps get raw array elements without any wrapper object
        CASE
          -- ROOT MAP: Gets array from run input
          -- Example: run input = [1, 2, 3]
          --          task 0 gets: 1
          --          task 1 gets: 2
          --          task 2 gets: 3
          WHEN step.deps_count = 0 THEN
            -- Root map (deps_count = 0): no dependencies, reads from run input.
            -- Extract the element at task_index from the run's input array.
            -- Note: If run input is not an array, this will return NULL
            -- and the flow will fail (validated in start_flow).
            jsonb_array_element(r.input, st.task_index)

          -- DEPENDENT MAP: Gets array from its single dependency
          -- Example: dependency output = ["a", "b", "c"]
          --          task 0 gets: "a"
          --          task 1 gets: "b"
          --          task 2 gets: "c"
          ELSE
            -- Has dependencies (should be exactly 1 for map steps).
            -- Extract the element at task_index from the dependency's output array.
            --
            -- Why the subquery with jsonb_each?
            -- - The dependency outputs a raw array: [1, 2, 3]
            -- - deps_outputs aggregates it into: {"dep_name": [1, 2, 3]}
            -- - We need to unwrap and get just the array value
            -- - Map steps have exactly 1 dependency (enforced by add_step)
            -- - So jsonb_each will return exactly 1 row
            -- - We extract the 'value' which is the raw array [1, 2, 3]
            -- - Then get the element at task_index from that array
            (SELECT jsonb_array_element(value, st.task_index)
            FROM jsonb_each(dep_out.deps_output)
            LIMIT 1)
        END

      -- -------------------- NON-MAP STEPS --------------------
      -- Regular (non-map) steps receive dependency outputs as a structured object.
      -- Root steps (no dependencies) get empty object - they access flow_input via context.
      -- Dependent steps get only their dependency outputs.
      ELSE
        -- Non-map steps get structured input with dependency keys only
        -- Example for dependent step: {
        --   "step1": {"output": "from_step1"},
        --   "step2": {"output": "from_step2"}
        -- }
        -- Example for root step: {}
        --
        -- Note: flow_input is available separately in the returned record
        -- for workers to access via context.flowInput
        coalesce(dep_out.deps_output, '{}'::jsonb)
    END as input,
    st.message_id as msg_id,
    st.task_index as task_index,
    -- flow_input: Original run input for worker context
    -- Only included for root non-map steps to avoid data duplication.
    -- Root map steps: flowInput IS the array, useless to include
    -- Dependent steps: lazy load via ctx.flowInput when needed
    CASE
      WHEN step.step_type != 'map' AND step.deps_count = 0
      THEN r.input
      ELSE NULL
    END as flow_input
  from tasks st
  join runs r on st.run_id = r.run_id
  join pgflow.steps step on
    step.flow_slug = st.flow_slug and
    step.step_slug = st.step_slug
  left join deps_outputs dep_out on
    dep_out.run_id = st.run_id and
    dep_out.step_slug = st.step_slug
  cross join _vr
  where _vr.visibility_updates >= 0;
END;
$$;


ALTER FUNCTION "pgflow"."start_tasks"("flow_slug" "text", "msg_ids" bigint[], "worker_id" "uuid", "queue_name" "text", "step_slug" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow"."track_worker_function"("function_name" "text", "start_mode" "text" DEFAULT 'http'::"text") RETURNS "void"
    LANGUAGE "sql"
    AS $$
insert into pgflow.worker_functions (function_name, start_mode, updated_at)
  values (track_worker_function.function_name, track_worker_function.start_mode, clock_timestamp())
  on conflict (function_name)
  do update set
    start_mode = excluded.start_mode,
    updated_at = clock_timestamp();
$$;


ALTER FUNCTION "pgflow"."track_worker_function"("function_name" "text", "start_mode" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "pgflow"."track_worker_function"("function_name" "text", "start_mode" "text") IS 'Registers an edge function for monitoring. Called by workers on startup.';



CREATE OR REPLACE FUNCTION "pgflow_telemetry"."bucket_count"("p_count" bigint) RETURNS "text"
    LANGUAGE "sql" IMMUTABLE PARALLEL SAFE
    SET "search_path" TO ''
    AS $$
select case
    when p_count <= 0 then '0'
    when p_count = 1 then '1'
    when p_count <= 3 then '2-3'
    when p_count <= 7 then '4-7'
    when p_count <= 15 then '8-15'
    when p_count <= 31 then '16-31'
    when p_count <= 63 then '32-63'
    when p_count <= 127 then '64-127'
    when p_count <= 255 then '128-255'
    else '256+'
  end
$$;


ALTER FUNCTION "pgflow_telemetry"."bucket_count"("p_count" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow_telemetry"."bucket_duration"("p_duration" interval) RETURNS "text"
    LANGUAGE "sql" IMMUTABLE PARALLEL SAFE
    SET "search_path" TO ''
    AS $$
select case
    when p_duration < '100 milliseconds'::interval then '<100ms'
    when p_duration < '1 second'::interval then '100-999ms'
    when p_duration < '10 seconds'::interval then '1-9.9s'
    when p_duration < '1 minute'::interval then '10-59s'
    when p_duration < '5 minutes'::interval then '1-4.9m'
    when p_duration < '30 minutes'::interval then '5-29m'
    when p_duration < '2 hours'::interval then '30m-1.9h'
    when p_duration < '1 day'::interval then '2-23h'
    when p_duration < '7 days'::interval then '1-6d'
    else '7d+'
  end
$$;


ALTER FUNCTION "pgflow_telemetry"."bucket_duration"("p_duration" interval) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow_telemetry"."bucket_steps"("p_steps" bigint) RETURNS "text"
    LANGUAGE "sql" IMMUTABLE PARALLEL SAFE
    SET "search_path" TO ''
    AS $$
select case
    when p_steps <= 1 then '1'
    when p_steps <= 3 then '2-3'
    when p_steps <= 7 then '4-7'
    when p_steps <= 15 then '8-15'
    when p_steps <= 31 then '16-31'
    else '32+'
  end
$$;


ALTER FUNCTION "pgflow_telemetry"."bucket_steps"("p_steps" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow_telemetry"."build_payload"("p_day" "date") RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $_$
with raw(metric, bucket, n) as (
    -- Adoption: was this database active during the completed day?
    select 'active_db_day'::text, 'yes'::text, null::text
    where exists (
      select 1 from pgflow.runs r
      where r.started_at >= p_day
        and r.started_at < p_day + 1
    )

    union all
    -- Version distribution of workers started during the day. The filter
    -- mirrors the receiver exactly: full semver grammar, at most 32
    -- characters (apps/telemetry-worker SEMVER_RE + bucket cap), so no
    -- free text can serialize even when a prefix matches.
    select
      'workers_by_version',
      w.pgflow_version,
      pgflow_telemetry.bucket_count(count(*))
    from pgflow.workers w
    where w.started_at >= p_day
      and w.started_at < p_day + 1
      and w.pgflow_version ~ '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$'
      and char_length(w.pgflow_version) <= 32
    group by w.pgflow_version

    union all
    -- Same-database upgrade: a version started today that no earlier row had.
    select 'version_changed', 'yes', null::text
    where exists (
      select 1 from pgflow.workers w
      where w.started_at >= p_day
        and w.started_at < p_day + 1
        and w.pgflow_version ~ '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$'
        and char_length(w.pgflow_version) <= 32
        and not exists (
          select 1 from pgflow.workers prev
          where prev.started_at < p_day
            and prev.pgflow_version = w.pgflow_version
        )
    )

    union all
    -- Worker function registry (current state, not windowed).
    select
      'worker_functions',
      pgflow_telemetry.bucket_count(count(*)),
      null::text
    from pgflow.worker_functions wf

    union all
    select
      'worker_functions_by_mode',
      wf.start_mode,
      pgflow_telemetry.bucket_count(count(*))
    from pgflow.worker_functions wf
    group by wf.start_mode

    union all
    select
      'worker_functions_disabled',
      pgflow_telemetry.bucket_count(count(*)),
      null::text
    from pgflow.worker_functions wf
    where not wf.enabled

    union all
    -- Worker churn during the day.
    select
      'workers_started_day',
      pgflow_telemetry.bucket_count(count(*)),
      null::text
    from pgflow.workers w
    where w.started_at >= p_day and w.started_at < p_day + 1

    union all
    select
      'workers_stopped_day',
      pgflow_telemetry.bucket_count(count(*)),
      null::text
    from pgflow.workers w
    where w.stopped_at >= p_day and w.stopped_at < p_day + 1

    union all
    select
      'workers_deprecated_day',
      pgflow_telemetry.bucket_count(count(*)),
      null::text
    from pgflow.workers w
    where w.deprecated_at >= p_day and w.deprecated_at < p_day + 1

    union all
    -- Restart churn per function (Supabase recycles every 150-400 s).
    -- Grouped by the emitted bucket: functions with 2 and 3 starts land
    -- in one 2-3 entry, not two.
    select
      'worker_starts_per_function',
      pgflow_telemetry.bucket_count(per_function.starts),
      pgflow_telemetry.bucket_count(count(*))
    from (
      select w.function_name, count(*) as starts
      from pgflow.workers w
      where w.started_at >= p_day and w.started_at < p_day + 1
      group by w.function_name
    ) per_function
    group by pgflow_telemetry.bucket_count(per_function.starts)

    union all
    -- Active-flow shape: steps per flow, histogram over active flows,
    -- grouped by the emitted bucket.
    select
      'steps_per_flow',
      per_flow.step_bucket,
      pgflow_telemetry.bucket_count(count(*))
    from (
      select pgflow_telemetry.bucket_steps(s.step_count) as step_bucket
      from (
        select s2.flow_slug, count(*) as step_count
        from pgflow.steps s2
        where s2.flow_slug in (
          select distinct r.flow_slug
          from pgflow.runs r
          where r.started_at >= p_day and r.started_at < p_day + 1
        )
        group by s2.flow_slug
      ) s
    ) per_flow
    group by per_flow.step_bucket

    union all
    -- Feature booleans, scoped to steps of active flows.
    select f.metric, 'yes', null::text
    from (
      select 'uses_map' as metric, exists (
        select 1 from pgflow.steps s
        where s.step_type = 'map'
          and s.flow_slug in (
            select distinct r.flow_slug from pgflow.runs r
            where r.started_at >= p_day and r.started_at < p_day + 1
          )
      ) as used
      union all
      select 'uses_root_map', exists (
        select 1 from pgflow.steps s
        where s.step_type = 'map' and s.deps_count = 0
          and s.flow_slug in (
            select distinct r.flow_slug from pgflow.runs r
            where r.started_at >= p_day and r.started_at < p_day + 1
          )
      )
      union all
      select 'uses_condition', exists (
        select 1 from pgflow.steps s
        where (s.required_input_pattern is not null or s.forbidden_input_pattern is not null)
          and s.flow_slug in (
            select distinct r.flow_slug from pgflow.runs r
            where r.started_at >= p_day and r.started_at < p_day + 1
          )
      )
      union all
      select 'uses_graceful_failure', exists (
        select 1 from pgflow.steps s
        where s.when_exhausted <> 'fail'
          and s.flow_slug in (
            select distinct r.flow_slug from pgflow.runs r
            where r.started_at >= p_day and r.started_at < p_day + 1
          )
      )
      union all
      select 'uses_skip_cascade', exists (
        select 1 from pgflow.steps s
        where s.when_unmet = 'skip-cascade'
          and s.flow_slug in (
            select distinct r.flow_slug from pgflow.runs r
            where r.started_at >= p_day and r.started_at < p_day + 1
          )
      )
      union all
      select 'uses_retry_override', exists (
        select 1 from pgflow.steps s
        where s.opt_max_attempts is not null
          and s.flow_slug in (
            select distinct r.flow_slug from pgflow.runs r
            where r.started_at >= p_day and r.started_at < p_day + 1
          )
      )
      union all
      select 'uses_timeout_override', exists (
        select 1 from pgflow.steps s
        where s.opt_timeout is not null
          and s.flow_slug in (
            select distinct r.flow_slug from pgflow.runs r
            where r.started_at >= p_day and r.started_at < p_day + 1
          )
      )
      union all
      select 'uses_start_delay', exists (
        select 1 from pgflow.steps s
        where s.opt_start_delay is not null
          and s.flow_slug in (
            select distinct r.flow_slug from pgflow.runs r
            where r.started_at >= p_day and r.started_at < p_day + 1
          )
      )
    ) f
    where f.used

    union all
    -- Queue-mode adoption among active flows.
    select
      'queue_mode',
      f.queue_mode,
      pgflow_telemetry.bucket_count(count(*))
    from pgflow.flows f
    where f.flow_slug in (
      select distinct r.flow_slug from pgflow.runs r
      where r.started_at >= p_day and r.started_at < p_day + 1
    )
    group by f.queue_mode

    union all
    -- Workload: runs started during the day.
    select
      'runs_started_day',
      pgflow_telemetry.bucket_count(count(*)),
      null::text
    from pgflow.runs r
    where r.started_at >= p_day and r.started_at < p_day + 1

    union all
    -- Run outcomes by terminal timestamp in window.
    select
      'run_outcomes',
      o.outcome,
      pgflow_telemetry.bucket_count(o.n)
    from (
      select 'completed' as outcome, count(*) as n
      from pgflow.runs r
      where r.completed_at >= p_day and r.completed_at < p_day + 1
      union all
      select 'failed', count(*)
      from pgflow.runs r
      where r.failed_at >= p_day and r.failed_at < p_day + 1
      union all
      select 'started', count(*)
      from pgflow.runs r
      where r.started_at >= p_day and r.started_at < p_day + 1
        and r.status = 'started'
    ) o

    union all
    -- Wall durations of runs that terminated during the day, grouped by
    -- the emitted duration bucket.
    select
      'run_wall_duration',
      d.duration_bucket,
      pgflow_telemetry.bucket_count(count(*))
    from (
      select pgflow_telemetry.bucket_duration(t.terminal_at - t.started_at)
        as duration_bucket
      from (
        select r.started_at, coalesce(r.completed_at, r.failed_at) as terminal_at
        from pgflow.runs r
        where coalesce(r.completed_at, r.failed_at) >= p_day
          and coalesce(r.completed_at, r.failed_at) < p_day + 1
      ) t
    ) d
    group by d.duration_bucket

    union all
    -- Wall durations of steps that terminated during the day, grouped by
    -- the emitted duration bucket.
    select
      'step_wall_duration',
      d.duration_bucket,
      pgflow_telemetry.bucket_count(count(*))
    from (
      select pgflow_telemetry.bucket_duration(t.terminal_at - t.started_at)
        as duration_bucket
      from (
        select ss.started_at, coalesce(ss.completed_at, ss.failed_at) as terminal_at
        from pgflow.step_states ss
        where ss.started_at is not null
          and coalesce(ss.completed_at, ss.failed_at) >= p_day
          and coalesce(ss.completed_at, ss.failed_at) < p_day + 1
      ) t
    ) d
    group by d.duration_bucket

    union all
    -- Task attempts for tasks queued during the day.
    select
      'task_attempts_day',
      pgflow_telemetry.bucket_count(coalesce(sum(t.attempts_count), 0)),
      null::text
    from pgflow.step_tasks t
    where t.queued_at >= p_day and t.queued_at < p_day + 1

    union all
    -- Map fan-out: initial task counts of steps started during the day,
    -- grouped by the emitted bucket.
    select
      'map_task_count',
      m.task_bucket,
      pgflow_telemetry.bucket_count(count(*))
    from (
      select pgflow_telemetry.bucket_steps(ss.initial_tasks) as task_bucket
      from pgflow.step_states ss
      where ss.started_at >= p_day and ss.started_at < p_day + 1
        and ss.initial_tasks >= 2
    ) m
    group by m.task_bucket
  ),
  ordered as (
    select
      case
        when raw.n is not null then
          jsonb_build_object('metric', raw.metric, 'bucket', raw.bucket, 'count', raw.n)
        else
          jsonb_build_object('metric', raw.metric, 'bucket', raw.bucket)
      end as contribution,
      row_number() over (
        order by raw.metric <> 'active_db_day', raw.metric, raw.bucket
      ) as rank
    from raw
  ),
  bounded as (
    -- Running size of the exact jsonb serialization: envelope bytes plus
    -- each contribution's serialized form and separator.
    select
      ordered.contribution,
      ordered.rank,
      envelope.bytes
        + sum(octet_length(ordered.contribution::text) + 2)
          over (order by ordered.rank)
        - 2 as cum_bytes
    from ordered
    cross join (
      select octet_length(
        jsonb_build_object('schema', 1, 'contributions', '[]'::jsonb)::text
      ) as bytes
    ) envelope
  )
  select jsonb_build_object(
    'schema', 1,
    'contributions', coalesce((
      select jsonb_agg(bounded.contribution order by bounded.rank)
      from bounded
      where bounded.rank <= 64
        and bounded.cum_bytes <= 2048
    ), '[]'::jsonb)
  )
$_$;


ALTER FUNCTION "pgflow_telemetry"."build_payload"("p_day" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow_telemetry"."disable"() RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('pgflow_telemetry_report')
  );

  begin
    perform cron.unschedule('pgflow_telemetry_report');
  exception when others then
    if position('could not find valid entry for job' in sqlerrm) = 0 then
      -- Permission and other cron failures stay visible: a broken opt-out
      -- must never report success silently.
      raise;
    end if;
    -- cron.unschedule found no job for the current role. That is either a
    -- genuinely absent job (idempotent disable) or a job scheduled by
    -- another role that row security hides from unschedule. Only the
    -- privileged check separates the two.
  end;

  if pgflow_telemetry.job_is_scheduled() then
    raise exception 'pgflow telemetry: cannot disable: job pgflow_telemetry_report is still scheduled by another role and stays ENABLED; run pgflow_telemetry.disable() as the role that installed pgflow';
  end if;

  -- Absence proven (after the caller's own unschedule above, other roles
  -- can still hold the same jobname, which the check above caught):
  -- reconcile any stale registry row and finish.
  delete from pgflow_telemetry.job_registry
  where jobname = 'pgflow_telemetry_report';
end
$$;


ALTER FUNCTION "pgflow_telemetry"."disable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow_telemetry"."enable"() RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $_$
declare
  v_jobid bigint;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('pgflow_telemetry_report')
  );

  perform pgflow_telemetry.disable();
  v_jobid := cron.schedule(
    'pgflow_telemetry_report',
    '17 3 * * *',
    $cron$begin; set local statement_timeout = '5 s'; select pgflow_telemetry.report(); commit;$cron$
  );
  insert into pgflow_telemetry.job_registry (jobname, jobid)
  values ('pgflow_telemetry_report', v_jobid)
  on conflict (jobname) do update
    set jobid = excluded.jobid, created_at = now();
end
$_$;


ALTER FUNCTION "pgflow_telemetry"."enable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow_telemetry"."job_is_scheduled"() RETURNS boolean
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_capable boolean;
  v_job_owner text;
begin
  select
    (not c.relrowsecurity)
    or r.rolsuper
    or r.rolbypassrls
    or (
      not c.relforcerowsecurity
      and pg_catalog.pg_has_role(current_user, c.relowner, 'usage')
    ),
    pg_catalog.pg_get_userbyid(c.relowner)
    into v_capable, v_job_owner
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n
    on n.oid = c.relnamespace
  cross join pg_catalog.pg_roles r
  where n.nspname = 'cron'
    and c.relname = 'job'
    and r.rolname = current_user;

  if not coalesce(v_capable, false) then
    -- Fail closed: absence cannot be proven from a visibility-limited
    -- query, so telemetry must stay ENABLED until an operator makes the
    -- helper's owner capable. Never grant privileges here dynamically.
    raise exception using message = pg_catalog.format(
      'pgflow telemetry: cannot prove the telemetry job absent: pgflow_telemetry.job_is_scheduled() owner %L is subject to cron.job row security; fix: ALTER FUNCTION pgflow_telemetry.job_is_scheduled() OWNER TO a superuser or BYPASSRLS role or a role that inherits the cron.job owner %L privileges, then rerun pgflow_telemetry.disable()',
      current_user,
      v_job_owner
    );
  end if;

  return exists (
    select 1 from cron.job j
    where j.jobname = 'pgflow_telemetry_report'
  );
end
$$;


ALTER FUNCTION "pgflow_telemetry"."job_is_scheduled"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow_telemetry"."preview"("p_day" "date" DEFAULT (CURRENT_DATE - 1)) RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$ select pgflow_telemetry.build_payload(p_day) $$;


ALTER FUNCTION "pgflow_telemetry"."preview"("p_day" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "pgflow_telemetry"."report"() RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  v_day date := current_date - 1;
  v_payload jsonb;
  v_request_id bigint;
begin
  -- Every failure path, including the gates below, returns a status:
  -- query cancellation (SQLSTATE 57014) or any gate failure must not
  -- escape this function (regression-tested in report.test.sql).
  begin
    if not exists (
      select 1 from pgflow.runs r
      where r.started_at >= v_day and r.started_at < v_day + 1
    ) then
      return 'skipped: inactive day';
    end if;

    if exists (
      select 1 from pgflow_telemetry.sent_reports s where s.day = v_day
    ) then
      return 'skipped: already reported';
    end if;

    -- Local CLI stack (developer machines, CI on supabase start) never sends.
    if pgflow.is_local() then
      return 'skipped: local';
    end if;
  exception
    when query_canceled then
      return 'error: canceled';
    when others then
      return 'error: gate failed';
  end;

  begin
    v_payload := pgflow_telemetry.build_payload(v_day);
    -- build_payload enforces the receiver's limits; this guard keeps a
    -- future regression from queueing a body the receiver would reject.
    if jsonb_array_length(v_payload->'contributions') > 64
      or octet_length(v_payload::text) > 2048 then
      return 'error: build failed';
    end if;
  exception
    when query_canceled then
      return 'error: canceled';
    when others then
      return 'error: build failed';
  end;

  -- pg_net queues transactionally: a failure in the audit insert or the
  -- prune rolls the queued request back with everything else in this block.
  begin
    v_request_id := net.http_post(
      url => 'https://telemetry.pgflow.dev',
      body => v_payload,
      headers => jsonb_build_object('Content-Type', 'application/json'),
      timeout_milliseconds => 5000
    );
    insert into pgflow_telemetry.sent_reports (day, payload, request_id)
    values (v_day, v_payload, v_request_id);

    delete from pgflow_telemetry.sent_reports
    where day < current_date - 90;
  exception
    when query_canceled then
      return 'error: canceled';
    when others then
      return 'error: send failed';
  end;

  return 'sent: ' || v_request_id;
end
$$;


ALTER FUNCTION "pgflow_telemetry"."report"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_manage_locations"("p_company_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select private.has_company_permission('settings:manage', p_company_id);
$$;


ALTER FUNCTION "private"."can_manage_locations"("p_company_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."client_ids_for_user"() RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'private', 'public', 'pg_temp'
    AS $$
  select c.id
  from client c
  where c.user_id = (select auth.uid())
$$;


ALTER FUNCTION "private"."client_ids_for_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."company_ids_for_user"() RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'private', 'public', 'pg_temp'
    AS $$
  select loc.company_id
  from location loc
  where loc.id in (select private.location_ids_for_user())
  union
  select cm.company_id
  from company_membership cm
  where cm.user_id = (select auth.uid())
$$;


ALTER FUNCTION "private"."company_ids_for_user"() OWNER TO "postgres";


COMMENT ON FUNCTION "private"."company_ids_for_user"() IS 'SELECT set lookup for company-scoped tables. JWT company_ids equivalent while 1:1.';



CREATE OR REPLACE FUNCTION "private"."company_storage_write_allowed"("object_name" "text") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
  with parsed as (
    select
      case
        when split_part(object_name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then split_part(object_name, '/', 1)::uuid
        else null::uuid
      end as company_id,
      split_part(object_name, '/', 2) as scope
  )
  select case
    when (select company_id from parsed) is null then false
    when (select scope from parsed) = 'profile' then
      private.has_permission_for_company('staff:manage', (select company_id from parsed))
      or private.has_permission_for_company('calendar:manage', (select company_id from parsed))
    when (select scope from parsed) = 'appointments' then
      private.has_permission_for_company('calendar:manage', (select company_id from parsed))
    when (select scope from parsed) = 'treatment_images' then
      private.has_permission_for_company('treatments:manage', (select company_id from parsed))
    when (select scope from parsed) in ('branding', 'illustrations') then
      private.has_permission_for_company('settings:manage', (select company_id from parsed))
    else false
  end
$_$;


ALTER FUNCTION "private"."company_storage_write_allowed"("object_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."create_location"("p_company_id" "uuid", "p_name" "text", "p_street" "text" DEFAULT NULL::"text", "p_city" "text" DEFAULT NULL::"text", "p_postal_code" "text" DEFAULT NULL::"text", "p_state" "text" DEFAULT NULL::"text", "p_country" "text" DEFAULT NULL::"text", "p_email" "text" DEFAULT NULL::"text", "p_image_url" "text" DEFAULT NULL::"text", "p_timezone" "text" DEFAULT NULL::"text", "p_slug" "text" DEFAULT NULL::"text", "p_is_active" boolean DEFAULT true, "p_is_listed" boolean DEFAULT false, "p_lat" double precision DEFAULT NULL::double precision, "p_lon" double precision DEFAULT NULL::double precision) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_primary public.location%rowtype;
  v_row public.location%rowtype;
  v_geo public.geography;
  v_slug text;
  v_tz text;
begin
  if p_company_id is null or coalesce(btrim(p_name), '') = '' then
    return jsonb_build_object('error', 'INVALID_INPUT');
  end if;

  if not private.can_manage_locations(p_company_id) then
    return jsonb_build_object('error', 'UNAUTHORIZED');
  end if;

  select *
    into v_primary
  from public.location
  where company_id = p_company_id
    and is_primary
  limit 1;

  if v_primary.id is null then
    return jsonb_build_object('error', 'PRIMARY_REQUIRED');
  end if;

  v_slug := nullif(btrim(coalesce(p_slug, '')), '');
  v_tz := coalesce(
    nullif(btrim(coalesce(p_timezone, '')), ''),
    v_primary.timezone,
    'Europe/Brussels'
  );

  if p_lat is not null and p_lon is not null then
    v_geo := st_setsrid(st_makepoint(p_lon, p_lat), 4326)::public.geography;
  else
    v_geo := v_primary.geo_location;
  end if;

  insert into public.location (
    company_id,
    name,
    slug,
    country,
    state,
    city,
    postal_code,
    street,
    geo_location,
    email,
    image_url,
    timezone,
    is_primary,
    is_listed,
    is_active,
    updated_at
  ) values (
    p_company_id,
    btrim(p_name),
    v_slug,
    coalesce(p_country, v_primary.country),
    coalesce(p_state, v_primary.state),
    coalesce(p_city, v_primary.city),
    coalesce(p_postal_code, v_primary.postal_code),
    coalesce(p_street, v_primary.street),
    v_geo,
    coalesce(p_email, v_primary.email),
    coalesce(p_image_url, v_primary.image_url),
    v_tz,
    false,
    coalesce(p_is_listed, false),
    coalesce(p_is_active, true),
    now()
  )
  returning * into v_row;

  return jsonb_build_object(
    'success', true,
    'id', v_row.id,
    'location', jsonb_build_object(
      'id', v_row.id,
      'company_id', v_row.company_id,
      'name', v_row.name,
      'slug', v_row.slug,
      'country', v_row.country,
      'state', v_row.state,
      'city', v_row.city,
      'postal_code', v_row.postal_code,
      'street', v_row.street,
      'email', v_row.email,
      'image_url', v_row.image_url,
      'timezone', v_row.timezone,
      'is_primary', v_row.is_primary,
      'is_listed', v_row.is_listed,
      'is_active', v_row.is_active,
      'lat', case
        when v_row.geo_location is null then null
        else st_y(v_row.geo_location::geometry)
      end,
      'lon', case
        when v_row.geo_location is null then null
        else st_x(v_row.geo_location::geometry)
      end
    )
  );
exception
  when unique_violation then
    return jsonb_build_object('error', 'CONFLICT');
end;
$$;


ALTER FUNCTION "private"."create_location"("p_company_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."deposit_policy_same_company"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.service_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.service s
    WHERE s.id = NEW.service_id AND s.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'deposit_policy.service_id must belong to company_id';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "private"."deposit_policy_same_company"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."enforce_location_product_rules"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_company_id uuid;
begin
  if tg_op = 'INSERT' then
    v_company_id := new.company_id;

    if new.is_primary
       and exists (
         select 1
         from public.location l
         where l.company_id = v_company_id
           and l.id is distinct from new.id
           and l.is_primary
       )
    then
      raise exception
        'company % already has a primary location',
        v_company_id;
    end if;

    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.is_primary and not new.is_primary then
      if not exists (
        select 1
        from public.location l
        where l.company_id = new.company_id
          and l.id is distinct from new.id
          and l.is_primary
      ) then
        raise exception
          'company % must keep exactly one primary location',
          new.company_id;
      end if;
    end if;

    if new.company_id is distinct from old.company_id then
      raise exception 'location.company_id cannot be moved';
    end if;

    return new;
  end if;

  if old.is_primary then
    raise exception
      'cannot delete the primary location of company % — create/promote another first, or deactivate with is_active=false',
      old.company_id;
  end if;

  if exists (
    select 1
    from public.appointment a
    where a.location_id = old.id
  ) then
    raise exception
      'cannot delete location %; appointments exist — set is_active=false instead',
      old.id;
  end if;

  return old;
end;
$$;


ALTER FUNCTION "private"."enforce_location_product_rules"() OWNER TO "postgres";


COMMENT ON FUNCTION "private"."enforce_location_product_rules"() IS 'Multi-location is always on: extra locations do not consult a company flag. Exactly one is_primary (with unique index location_one_primary_per_company). Hard-delete blocked for primary and for any location with appointments; close via is_active=false.';



CREATE OR REPLACE FUNCTION "private"."enforce_membership_role_scope"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'private', 'public', 'pg_temp'
    AS $$
declare
  v_scope text;
  v_expected text;
begin
  select scope
    into v_scope
  from public.role
  where id = new.role_id;

  if v_scope is null then
    raise exception 'role % does not exist', new.role_id;
  end if;

  if tg_table_name = 'company_membership' then
    v_expected := 'company';
  elsif tg_table_name = 'location_membership' then
    v_expected := 'location';
  else
    raise exception 'enforce_membership_role_scope on unexpected table %', tg_table_name;
  end if;

  if v_scope is distinct from v_expected then
    raise exception
      'role.scope % cannot be assigned on %',
      v_scope,
      tg_table_name;
  end if;

  return new;
end;
$$;


ALTER FUNCTION "private"."enforce_membership_role_scope"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."expire_booking_holds_for_staff"("p_staff_id" "uuid", "p_range_start" timestamp with time zone, "p_range_end" timestamp with time zone) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'private', 'pg_temp'
    AS $$
declare
  n int;
begin
  update public.booking_hold h
  set status = 'expired'
  where h.status = 'active'
    and h.expires_at < now()
    and h.staff_id = p_staff_id
    and tstzrange(h.starts_at, h.ends_at) && tstzrange(p_range_start, p_range_end);

  get diagnostics n = row_count;
  return n;
end;
$$;


ALTER FUNCTION "private"."expire_booking_holds_for_staff"("p_staff_id" "uuid", "p_range_start" timestamp with time zone, "p_range_end" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."guard_client_user_id"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'private', 'public', 'pg_temp'
    AS $$
begin
  if current_user in ('service_role', 'postgres', 'supabase_admin')
     or coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;

  if tg_op = 'INSERT' and new.user_id is not null then
    raise exception 'client.user_id can only be set by the service role'
      using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'client.user_id can only be changed by the service role'
      using errcode = '42501';
  end if;

  return new;
end
$$;


ALTER FUNCTION "private"."guard_client_user_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."has_company_permission"("perm" "text", "p_company_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'private', 'public', 'pg_temp'
    AS $$
  select exists (
    select 1 from company_membership cm
    join role_permission rp on rp.role_id = cm.role_id
    where cm.user_id = (select auth.uid())
      and cm.company_id = p_company_id
      and rp.permission_key = perm
  );
$$;


ALTER FUNCTION "private"."has_company_permission"("perm" "text", "p_company_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "private"."has_company_permission"("perm" "text", "p_company_id" "uuid") IS 'Company-scoped permission (owner/admin). Scope always required.';



CREATE OR REPLACE FUNCTION "private"."has_permission"("perm" "text", "p_location_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'private', 'public', 'pg_temp'
    AS $$
  select exists (
    select 1 from location_membership lm
    join role_permission rp on rp.role_id = lm.role_id
    where lm.user_id = (select auth.uid())
      and lm.is_active and lm.location_id = p_location_id
      and rp.permission_key = perm
  )
  or exists (
    select 1 from location loc
    join company_membership cm on cm.company_id = loc.company_id
    join role_permission rp on rp.role_id = cm.role_id
    where cm.user_id = (select auth.uid())
      and loc.id = p_location_id
      and rp.permission_key = perm
  );
$$;


ALTER FUNCTION "private"."has_permission"("perm" "text", "p_location_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "private"."has_permission"("perm" "text", "p_location_id" "uuid") IS 'Location-scoped permission. Location membership OR company membership on that location''s company.';



CREATE OR REPLACE FUNCTION "private"."has_permission_for_company"("perm" "text", "p_company_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'private', 'public', 'pg_temp'
    AS $$
  select private.has_company_permission(perm, p_company_id)
  or exists (
    select 1
    from location loc
    where loc.company_id = p_company_id
      and private.has_permission(perm, loc.id)
  );
$$;


ALTER FUNCTION "private"."has_permission_for_company"("perm" "text", "p_company_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "private"."has_permission_for_company"("perm" "text", "p_company_id" "uuid") IS 'WRITE: has_company_permission OR has_permission on any location of the company.';



CREATE OR REPLACE FUNCTION "private"."json_text"("p_value" "jsonb", "p_max" integer) RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    AS $$
  select case
    when p_value is null or jsonb_typeof(p_value) <> 'string' then ''
    else left(btrim(p_value #>> '{}'), p_max)
  end;
$$;


ALTER FUNCTION "private"."json_text"("p_value" "jsonb", "p_max" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."keep_in_setup_location_private"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_status text;
begin
  select c.setup_status into v_status
  from public.company c
  where c.id = new.company_id;
  if v_status = 'in_setup' then
    new.is_active := false;
    new.is_listed := false;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "private"."keep_in_setup_location_private"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."location_ids_for_user"() RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'private', 'public', 'pg_temp'
    AS $$
  select lm.location_id
  from location_membership lm
  where lm.user_id = (select auth.uid())
    and lm.is_active
  union
  select loc.id
  from location loc
  join company_membership cm on cm.company_id = loc.company_id
  where cm.user_id = (select auth.uid())
$$;


ALTER FUNCTION "private"."location_ids_for_user"() OWNER TO "postgres";


COMMENT ON FUNCTION "private"."location_ids_for_user"() IS 'SELECT set lookup. Not for per-row has_permission on calendar.';



CREATE OR REPLACE FUNCTION "private"."order_item_stamp_catalog_price"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  catalog_price numeric;
BEGIN
  catalog_price := NULL;

  IF NEW.product_id IS NOT NULL THEN
    SELECT p.price_gross INTO catalog_price
    FROM public.product p
    WHERE p.id = NEW.product_id;
  ELSIF NEW.service_variant_id IS NOT NULL THEN
    SELECT sv.price INTO catalog_price
    FROM public.service_variant sv
    WHERE sv.id = NEW.service_variant_id;
  END IF;

  IF catalog_price IS NOT NULL THEN
    NEW.unit_price := catalog_price;
  END IF;

  NEW.discount_amount := greatest(0, coalesce(NEW.discount_amount, 0));
  IF NEW.unit_price IS NOT NULL AND NEW.quantity IS NOT NULL THEN
    NEW.discount_amount := least(NEW.discount_amount, NEW.quantity * NEW.unit_price);
    NEW.total := round((NEW.quantity * NEW.unit_price - NEW.discount_amount)::numeric, 2);
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "private"."order_item_stamp_catalog_price"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."payment_normalize_status"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  s text;
  ps text;
BEGIN
  s := lower(btrim(coalesce(NEW.status, '')));
  ps := lower(btrim(coalesce(NEW.payment_status, '')));

  IF s IN ('success','completed','paid') THEN
    s := 'succeeded';
  ELSIF s IN ('unpaid') THEN
    s := 'pending';
  END IF;

  IF s NOT IN ('pending','succeeded','failed','refunded') THEN
    IF ps IN ('paid','completed') THEN
      s := 'succeeded';
    ELSIF ps IN ('failed') THEN
      s := 'failed';
    ELSIF ps IN ('refunded') THEN
      s := 'refunded';
    ELSE
      s := 'pending';
    END IF;
  END IF;

  NEW.status := s;
  NEW.payment_status := CASE s
    WHEN 'pending' THEN 'unpaid'
    WHEN 'succeeded' THEN 'paid'
    WHEN 'failed' THEN 'failed'
    WHEN 'refunded' THEN 'refunded'
  END;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "private"."payment_normalize_status"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."reject_membership_while_company_in_setup"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_company uuid;
begin
  if tg_table_name = 'company_membership' then
    v_company := new.company_id;
  else
    select l.company_id into v_company
    from public.location l
    where l.id = new.location_id;
  end if;

  if v_company is not null and (
    exists (
      select 1
      from public.company c
      where c.id = v_company
        and c.setup_status = 'in_setup'
    )
    or exists (
      select 1
      from public.company_setup s
      where s.company_id = v_company
        and s.status = 'in_progress'
    )
  ) then
    raise exception 'This salon is still in setup' using errcode = '42501';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "private"."reject_membership_while_company_in_setup"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."release_all_expired_deposit_holds"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'private', 'pg_temp'
    AS $$
declare
  r record;
  n int := 0;
begin
  for r in
    select a.id
    from public.appointment a
    where a.status = 'pending_deposit'
      and a.is_canceled = false
      and a.deposit_paid_at is null
      and a.hold_expires_at is not null
      and a.hold_expires_at < now()
  loop
    if private.release_deposit_hold(r.id) then
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;


ALTER FUNCTION "private"."release_all_expired_deposit_holds"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."release_deposit_hold"("p_appointment_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'private', 'pg_temp'
    AS $$
declare
  v_segment_ids uuid[];
begin
  update public.appointment a
  set
    is_canceled = true,
    canceled_by = coalesce(a.canceled_by, 'deposit_hold_release'),
    status = case when a.status = 'pending_deposit' then 'canceled' else a.status end,
    hold_expires_at = null,
    updated_at = now()
  where a.id = p_appointment_id
    and a.is_canceled = false
    and a.status = 'pending_deposit'
    and a.deposit_paid_at is null;

  if not found then
    return false;
  end if;

  select array_agg(s.id)
  into v_segment_ids
  from public.appointment_segment s
  where s.appointment_id = p_appointment_id;

  if v_segment_ids is not null then
    update public.appointment_segment_phase asp
    set allow_overlap = true,
        updated_at = now()
    where asp.appointment_segment_id = any (v_segment_ids)
      and asp.allow_overlap = false;
  end if;

  return true;
end;
$$;


ALTER FUNCTION "private"."release_deposit_hold"("p_appointment_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."release_expired_deposit_holds_for_staff"("p_staff_id" "uuid", "p_range_start" timestamp with time zone, "p_range_end" timestamp with time zone) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'private', 'pg_temp'
    AS $$
declare
  r record;
  n int := 0;
begin
  for r in
    select distinct a.id
    from public.appointment a
    join public.appointment_segment s on s.appointment_id = a.id
    join public.appointment_segment_phase asp on asp.appointment_segment_id = s.id
    where a.status = 'pending_deposit'
      and a.is_canceled = false
      and a.deposit_paid_at is null
      and a.hold_expires_at is not null
      and a.hold_expires_at < now()
      and asp.staff_id = p_staff_id
      and asp.phase_type in ('busy', 'buffer')
      and asp.allow_overlap = false
      and tstzrange(asp.starts_at, asp.ends_at) && tstzrange(p_range_start, p_range_end)
  loop
    if private.release_deposit_hold(r.id) then
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;


ALTER FUNCTION "private"."release_expired_deposit_holds_for_staff"("p_staff_id" "uuid", "p_range_start" timestamp with time zone, "p_range_end" timestamp with time zone) OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."company_setup" (
    "user_id" "uuid" NOT NULL,
    "company_id" "uuid",
    "location_id" "uuid",
    "current_step" smallint DEFAULT 1 NOT NULL,
    "business_name" "text",
    "website" "text",
    "categories" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "team_size" "text",
    "current_software" "text",
    "address" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "opening_hours" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "completed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "status" "text" DEFAULT 'in_progress'::"text" NOT NULL,
    "idempotency_key" "text",
    CONSTRAINT "company_setup_current_step_check" CHECK ((("current_step" >= 1) AND ("current_step" <= 6))),
    CONSTRAINT "company_setup_status_check" CHECK (("status" = ANY (ARRAY['in_progress'::"text", 'completed'::"text"]))),
    CONSTRAINT "company_setup_status_completed_at_check" CHECK (((("status" = 'in_progress'::"text") AND ("completed_at" IS NULL)) OR (("status" = 'completed'::"text") AND ("completed_at" IS NOT NULL))))
);


ALTER TABLE "public"."company_setup" OWNER TO "postgres";


COMMENT ON COLUMN "public"."company_setup"."user_id" IS 'Creator of this draft. One person may have one draft per company.';



COMMENT ON COLUMN "public"."company_setup"."status" IS 'in_progress drafts do not grant app access. completed_at, not current_step, is the completion signal.';



CREATE OR REPLACE FUNCTION "private"."salon_setup_payload"("p_setup" "public"."company_setup") RETURNS "jsonb"
    LANGUAGE "sql" IMMUTABLE
    AS $$
  select jsonb_build_object(
    'id', p_setup.id,
    'companyId', p_setup.company_id,
    'locationId', p_setup.location_id,
    'currentStep', p_setup.current_step,
    'status', p_setup.status,
    'businessName', p_setup.business_name,
    'website', p_setup.website,
    'categories', to_jsonb(p_setup.categories),
    'teamSize', p_setup.team_size,
    'currentSoftware', p_setup.current_software,
    'address', p_setup.address,
    'openingHours', p_setup.opening_hours,
    'completedAt', p_setup.completed_at
  );
$$;


ALTER FUNCTION "private"."salon_setup_payload"("p_setup" "public"."company_setup") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."service_is_marketplace_visible"("p_service_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1
    from public.service s
    where s.id = p_service_id
      and s.is_marketplace_visible = true
  );
$$;


ALTER FUNCTION "private"."service_is_marketplace_visible"("p_service_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."setup_editor_allowed"("p_setup" "public"."company_setup") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select p_setup.user_id = (select auth.uid())
    or exists (
      select 1
      from public.company_membership cm
      join public.role r on r.id = cm.role_id
      where cm.user_id = (select auth.uid())
        and cm.company_id = p_setup.company_id
        and r.name = 'owner'
        and r.scope = 'company'
        and r.is_system is true
    );
$$;


ALTER FUNCTION "private"."setup_editor_allowed"("p_setup" "public"."company_setup") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."sync_company_id_from_location"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if new.location_id is null and new.company_id is not null then
    select id
      into new.location_id
    from public.location
    where company_id = new.company_id
      and is_primary
    limit 1;
  end if;

  if new.location_id is null then
    raise exception
      'location_id is required (or company_id so the primary location can be resolved)';
  end if;

  select company_id
    into new.company_id
  from public.location
  where id = new.location_id;

  if new.company_id is null then
    raise exception 'location % not found', new.location_id;
  end if;

  return new;
end;
$$;


ALTER FUNCTION "private"."sync_company_id_from_location"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."sync_company_setup_access"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if new.company_id is null then
    return new;
  end if;

  if new.status = 'in_progress' then
    update public.company
    set setup_status = 'in_setup'
    where id = new.company_id
      and setup_status is distinct from 'in_setup';

    update public.location
    set is_active = false,
        is_listed = false
    where company_id = new.company_id
      and (is_active or is_listed);

    delete from public.location_membership lm
    using public.location l
    where lm.location_id = l.id
      and l.company_id = new.company_id;

    delete from public.company_membership
    where company_id = new.company_id;
  elsif new.status = 'completed' then
    update public.company
    set setup_status = 'established'
    where id = new.company_id
      and setup_status is distinct from 'established';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "private"."sync_company_setup_access"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."touch_company_payment_account_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'private', 'public', 'pg_temp'
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "private"."touch_company_payment_account_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."touch_company_setup_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin new.updated_at = now(); return new; end;
$$;


ALTER FUNCTION "private"."touch_company_setup_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."update_location"("p_location_id" "uuid", "p_name" "text" DEFAULT NULL::"text", "p_street" "text" DEFAULT NULL::"text", "p_city" "text" DEFAULT NULL::"text", "p_postal_code" "text" DEFAULT NULL::"text", "p_state" "text" DEFAULT NULL::"text", "p_country" "text" DEFAULT NULL::"text", "p_email" "text" DEFAULT NULL::"text", "p_image_url" "text" DEFAULT NULL::"text", "p_timezone" "text" DEFAULT NULL::"text", "p_slug" "text" DEFAULT NULL::"text", "p_is_active" boolean DEFAULT NULL::boolean, "p_is_listed" boolean DEFAULT NULL::boolean, "p_lat" double precision DEFAULT NULL::double precision, "p_lon" double precision DEFAULT NULL::double precision) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'private', 'public', 'pg_temp'
    AS $$
declare
  v_row public.location%rowtype;
  v_geo public.geography;
begin
  if p_location_id is null then
    return jsonb_build_object('error', 'INVALID_INPUT');
  end if;

  select *
    into v_row
  from public.location
  where id = p_location_id;

  if v_row.id is null then
    return jsonb_build_object('error', 'NOT_FOUND');
  end if;

  if not private.can_manage_locations(v_row.company_id) then
    return jsonb_build_object('error', 'UNAUTHORIZED');
  end if;

  if p_lat is not null and p_lon is not null then
    v_geo := st_setsrid(st_makepoint(p_lon, p_lat), 4326)::public.geography;
  else
    v_geo := v_row.geo_location;
  end if;

  update public.location
  set
    name = coalesce(nullif(btrim(coalesce(p_name, '')), ''), name),
    street = case when p_street is null then street else nullif(btrim(p_street), '') end,
    city = case when p_city is null then city else nullif(btrim(p_city), '') end,
    postal_code = case when p_postal_code is null then postal_code else nullif(btrim(p_postal_code), '') end,
    state = case when p_state is null then state else nullif(btrim(p_state), '') end,
    country = case when p_country is null then country else nullif(btrim(p_country), '') end,
    email = case when p_email is null then email else nullif(btrim(p_email), '') end,
    image_url = case when p_image_url is null then image_url else nullif(btrim(p_image_url), '') end,
    timezone = case
      when p_timezone is null then timezone
      else coalesce(nullif(btrim(p_timezone), ''), 'Europe/Brussels')
    end,
    slug = case when p_slug is null then slug else nullif(btrim(p_slug), '') end,
    is_active = coalesce(p_is_active, is_active),
    is_listed = coalesce(p_is_listed, is_listed),
    geo_location = v_geo,
    updated_at = now()
  where id = p_location_id
  returning * into v_row;

  return jsonb_build_object(
    'success', true,
    'id', v_row.id,
    'location', jsonb_build_object(
      'id', v_row.id,
      'company_id', v_row.company_id,
      'name', v_row.name,
      'slug', v_row.slug,
      'country', v_row.country,
      'state', v_row.state,
      'city', v_row.city,
      'postal_code', v_row.postal_code,
      'street', v_row.street,
      'email', v_row.email,
      'image_url', v_row.image_url,
      'timezone', v_row.timezone,
      'is_primary', v_row.is_primary,
      'is_listed', v_row.is_listed,
      'is_active', v_row.is_active,
      'lat', case
        when v_row.geo_location is null then null
        else st_y(v_row.geo_location::geometry)
      end,
      'lon', case
        when v_row.geo_location is null then null
        else st_x(v_row.geo_location::geometry)
      end
    )
  );
exception
  when unique_violation then
    return jsonb_build_object('error', 'CONFLICT');
end;
$$;


ALTER FUNCTION "private"."update_location"("p_location_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."account_workspaces"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_confirmed boolean;
  v_companies jsonb;
  v_drafts jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('error', 'unauthenticated');
  end if;

  select u.email_confirmed_at is not null
  into v_confirmed
  from auth.users u
  where u.id = v_uid;

  select coalesce(jsonb_agg(to_jsonb(company_rows) order by company_rows.name, company_rows.id), '[]'::jsonb)
  into v_companies
  from (
    select
      c.id,
      c.name,
      case
        when exists (
          select 1
          from public.company_membership cm
          where cm.user_id = v_uid
            and cm.company_id = c.id
        ) then 'company'
        else 'location'
      end as via
    from public.company c
    where c.setup_status = 'established'
      and not exists (
        select 1
        from public.company_setup s
        where s.company_id = c.id
          and s.status = 'in_progress'
      )
      and (
        exists (
          select 1
          from public.company_membership cm
          where cm.user_id = v_uid
            and cm.company_id = c.id
        )
        or exists (
          select 1
          from public.location_membership lm
          join public.location l on l.id = lm.location_id
          where lm.user_id = v_uid
            and lm.is_active
            and l.company_id = c.id
        )
      )
  ) company_rows;

  select coalesce(jsonb_agg(to_jsonb(draft_rows) order by draft_rows.name, draft_rows.id), '[]'::jsonb)
  into v_drafts
  from (
    select
      s.id,
      s.company_id as "companyId",
      coalesce(nullif(s.business_name, ''), 'New salon') as name,
      s.current_step as "currentStep"
    from public.company_setup s
    where s.user_id = v_uid
      and s.status = 'in_progress'
  ) draft_rows;

  return jsonb_build_object(
    'emailConfirmed', coalesce(v_confirmed, false),
    'companies', v_companies,
    'drafts', v_drafts
  );
end;
$$;


ALTER FUNCTION "public"."account_workspaces"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."account_workspaces"() IS 'Established companies, active location access, and unfinished drafts for the signed-in user. Lookup failures surface as RPC errors and must not be treated as an empty account.';



CREATE OR REPLACE FUNCTION "public"."adjust_product_stock"("p_product_id" "uuid", "p_delta" numeric) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  before_qty numeric;
  after_qty numeric;
BEGIN
  SELECT coalesce(stock_qty, 0) INTO before_qty
  FROM public.product
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'product % not found', p_product_id;
  END IF;

  after_qty := greatest(0, before_qty + coalesce(p_delta, 0));

  UPDATE public.product
  SET stock_qty = after_qty,
      updated_at = now()
  WHERE id = p_product_id;

  RETURN jsonb_build_object(
    'stock_before', before_qty,
    'stock_after', after_qty,
    'applied_delta', after_qty - before_qty,
    'clamped', (after_qty - before_qty) IS DISTINCT FROM coalesce(p_delta, 0)
  );
END;
$$;


ALTER FUNCTION "public"."adjust_product_stock"("p_product_id" "uuid", "p_delta" numeric) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."check_rate_limit"("p_key" "text", "p_limit" integer, "p_window_seconds" integer) RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_count integer;
begin
  insert into public.rate_limit_counter as r (key, window_start, count)
  values (p_key, now(), 1)
  on conflict (key) do update set
    count = case
      when r.window_start < now() - make_interval(secs => p_window_seconds) then 1
      else r.count + 1
    end,
    window_start = case
      when r.window_start < now() - make_interval(secs => p_window_seconds) then now()
      else r.window_start
    end
  returning r.count into v_count;

  return v_count <= p_limit;
end;
$$;


ALTER FUNCTION "public"."check_rate_limit"("p_key" "text", "p_limit" integer, "p_window_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_appointment"("p_company_id" "uuid", "p_staff_id" "uuid", "p_client_id" "uuid", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb" DEFAULT '[]'::"jsonb", "p_location_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'private', 'pg_temp'
    AS $$
declare
  v_appointment_id uuid;
  v_header_staff_id uuid;
  v_cursor timestamptz;
  v_end timestamptz;
  v_segment jsonb;
  v_sequence integer := 0;
  v_service_id uuid;
  v_variant_id uuid;
  v_segment_staff_id uuid;
  v_segment_id uuid;
  v_seg_start timestamptz;
  v_variant record;
  v_phase record;
  v_phase_start timestamptz;
  v_phase_end timestamptz;
  v_has_phases boolean;
  v_price numeric;
  v_price_net numeric;
  v_total_price numeric := 0;
  v_seg_client_end timestamptz;
  v_client_end timestamptz;
  v_client_minutes integer := 0;
  v_phase_allow_overlap boolean;
  v_tz text := 'Europe/Brussels';
  v_location_id uuid;
begin
  -- p_price is ignored: the header price is repriced server-side below.
  if p_location_id is not null
     and not exists (
       select 1
       from public.location loc
       where loc.id = p_location_id
         and loc.company_id = p_company_id
         and loc.is_active
     )
  then
    return jsonb_build_object('error', 'INVALID_LOCATION');
  end if;

  select coalesce(
    (select loc.timezone from public.location loc where loc.id = p_location_id),
    (select loc.timezone from public.location loc where loc.company_id = p_company_id and loc.is_primary),
    'Europe/Brussels'
  ) into v_tz;

  if p_segments is null or jsonb_typeof(p_segments) <> 'array' or jsonb_array_length(p_segments) = 0 then
    return jsonb_build_object('error', 'NO_SEGMENTS');
  end if;

  v_segment := p_segments -> 0;
  v_header_staff_id := coalesce(
    nullif(v_segment->>'staff_id', '')::uuid,
    p_staff_id
  );
  v_cursor := p_start;
  v_client_end := p_start;

  insert into public.appointment (
    company_id, staff_id, client_id,
    price, notes,
    "start", "end", image_path,
    allow_overlap,
    location_id
  ) values (
    p_company_id,
    v_header_staff_id,
    p_client_id,
    p_price,
    p_notes,
    p_start at time zone v_tz,
    p_end at time zone v_tz,
    p_image_path,
    true,
    p_location_id
  )
  returning id into v_appointment_id;

  select a.location_id
    into v_location_id
  from public.appointment a
  where a.id = v_appointment_id;

  insert into public.client_location (client_id, location_id)
  select p_client_id, a.location_id
  from public.appointment a
  where a.id = v_appointment_id
  on conflict (client_id, location_id) do nothing;

  for v_segment in select value from jsonb_array_elements(p_segments)
  loop
    v_variant_id := nullif(v_segment->>'service_variant_id', '')::uuid;
    v_service_id := nullif(v_segment->>'service_id', '')::uuid;
    v_segment_staff_id := coalesce(
      nullif(v_segment->>'staff_id', '')::uuid,
      p_staff_id
    );

    if v_variant_id is null or v_segment_staff_id is null then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_SEGMENT');
    end if;

    -- The variant must be bookable: active, not deleted, and its parent
    -- service active too. The variant is the source of truth for service_id
    -- and price; caller-supplied service_id is ignored.
    select sv.id, sv.service_id, sv.price, sv.price_net, sv.client_duration_minutes
      into v_variant
    from public.service_variant sv
    join public.service s on s.id = sv.service_id
    where sv.id = v_variant_id
      and sv.company_id = p_company_id
      and coalesce(sv.is_deleted, false) = false
      and coalesce(sv.is_active, false) = true
      and coalesce(s.is_deleted, false) = false
      and coalesce(s.is_active, false) = true;

    if v_variant.id is null then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_SERVICE_VARIANT');
    end if;

    v_service_id := v_variant.service_id;

    if not exists (
      select 1
      from public.staff st
      where st.id = v_segment_staff_id
        and st.company_id = p_company_id
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_STAFF');
    end if;

    -- Qualification is per-location (staff_service.location_id NOT NULL);
    -- when the booking has no location yet, any-location qualification counts.
    if not exists (
      select 1
      from public.staff_service ss
      where ss.staff_id = v_segment_staff_id
        and ss.service_id = v_service_id
        and ss.company_id = p_company_id
        and (p_location_id is null or ss.location_id = p_location_id)
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'STAFF_NOT_QUALIFIED');
    end if;

    if p_location_id is not null and not exists (
      select 1
      from public.location_service ls
      where ls.location_id = p_location_id
        and ls.service_id = v_service_id
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'SERVICE_NOT_AT_LOCATION');
    end if;

    v_price := v_variant.price;
    v_price_net := v_variant.price_net;
    v_total_price := v_total_price + coalesce(v_variant.price, 0);
    v_seg_start := v_cursor;
    v_seg_client_end := v_cursor;

    select exists (
      select 1 from public.service_variant_phase p
      where p.service_variant_id = v_variant_id
    ) into v_has_phases;

    insert into public.appointment_segment (
      company_id, appointment_id, service_id, service_variant_id, staff_id,
      sequence, starts_at, ends_at, price, price_net, allow_overlap,
      location_id
    ) values (
      p_company_id, v_appointment_id, v_service_id, v_variant_id, v_segment_staff_id,
      v_sequence, v_seg_start, v_seg_start + interval '1 minute', v_price, v_price_net, false,
      p_location_id
    )
    returning id into v_segment_id;

    if v_has_phases then
      for v_phase in
        select sequence, phase_type, duration_minutes
        from public.service_variant_phase p
        where p.service_variant_id = v_variant_id
        order by sequence
      loop
        v_phase_start := v_cursor;
        v_phase_end := v_cursor + make_interval(mins => v_phase.duration_minutes::integer);
        v_phase_allow_overlap := (v_phase.phase_type = 'free');

        if v_phase.phase_type in ('busy', 'buffer') then
          if not public.staff_is_on_schedule(p_company_id, v_segment_staff_id, v_phase_start, v_phase_end, v_location_id) then
            delete from public.appointment where id = v_appointment_id;
            return jsonb_build_object('error', 'NOT_AVAILABLE');
          end if;
        end if;

        insert into public.appointment_segment_phase (
          company_id, appointment_segment_id, staff_id,
          sequence, phase_type, starts_at, ends_at, allow_overlap,
          location_id
        ) values (
          p_company_id, v_segment_id, v_segment_staff_id,
          v_phase.sequence, v_phase.phase_type, v_phase_start, v_phase_end, v_phase_allow_overlap,
          p_location_id
        );

        if v_phase.phase_type in ('busy', 'free') then
          v_seg_client_end := v_phase_end;
          v_client_end := v_phase_end;
          v_client_minutes := v_client_minutes + v_phase.duration_minutes::integer;
        end if;

        v_cursor := v_phase_end;
      end loop;
    else
      v_phase_start := v_cursor;
      v_phase_end := v_cursor + make_interval(mins => coalesce(v_variant.client_duration_minutes, 0)::integer);
      if v_phase_end <= v_phase_start then
        delete from public.appointment where id = v_appointment_id;
        return jsonb_build_object('error', 'INVALID_SERVICE_VARIANT');
      end if;
      if not public.staff_is_on_schedule(p_company_id, v_segment_staff_id, v_phase_start, v_phase_end, v_location_id) then
        delete from public.appointment where id = v_appointment_id;
        return jsonb_build_object('error', 'NOT_AVAILABLE');
      end if;
      insert into public.appointment_segment_phase (
        company_id, appointment_segment_id, staff_id,
        sequence, phase_type, starts_at, ends_at, allow_overlap,
        location_id
      ) values (
        p_company_id, v_segment_id, v_segment_staff_id,
        0, 'busy', v_phase_start, v_phase_end, false,
        p_location_id
      );
      v_seg_client_end := v_phase_end;
      v_client_end := v_phase_end;
      v_client_minutes := v_client_minutes + coalesce(v_variant.client_duration_minutes, 0)::integer;
      v_cursor := v_phase_end;
    end if;

    update public.appointment_segment
    set ends_at = v_seg_client_end
    where id = v_segment_id;

    v_sequence := v_sequence + 1;
  end loop;

  v_end := v_client_end;

  -- Server-side reprice: the header price is the sum of catalog prices, not
  -- the caller-supplied p_price.
  update public.appointment
  set
    "end" = v_end at time zone v_tz,
    price = v_total_price
  where id = v_appointment_id;

  return jsonb_build_object('success', true, 'id', v_appointment_id);

exception
  when exclusion_violation then
    return jsonb_build_object('error', 'CONFLICT_DETECTED');
  when unique_violation then
    return jsonb_build_object('error', 'CONFLICT_DETECTED');
  when serialization_failure then
    return jsonb_build_object('error', 'CONCURRENCY_RETRY');
  when others then
    return jsonb_build_object('error', 'INTERNAL');
end;
$$;


ALTER FUNCTION "public"."create_appointment"("p_company_id" "uuid", "p_staff_id" "uuid", "p_client_id" "uuid", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb", "p_location_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_appointment_staff"("p_company_id" "uuid", "p_staff_id" "uuid", "p_client_id" "uuid", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb", "p_staff_notes" "text" DEFAULT NULL::"text", "p_email" "text" DEFAULT NULL::"text", "p_first_name" "text" DEFAULT NULL::"text", "p_last_name" "text" DEFAULT NULL::"text", "p_phone" "text" DEFAULT NULL::"text", "p_location_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'private', 'pg_temp'
    AS $$
declare
  v_appointment_id uuid;
  v_client_id uuid;
  v_header_staff_id uuid;
  v_cursor timestamptz;
  v_end timestamptz;
  v_segment jsonb;
  v_sequence integer := 0;
  v_service_id uuid;
  v_variant_id uuid;
  v_segment_staff_id uuid;
  v_segment_id uuid;
  v_seg_start timestamptz;
  v_variant record;
  v_phase record;
  v_phase_start timestamptz;
  v_phase_end timestamptz;
  v_has_phases boolean;
  v_price numeric;
  v_price_net numeric;
  v_total_price numeric := 0;
  v_seg_client_end timestamptz;
  v_client_end timestamptz;
  v_client_minutes integer := 0;
  v_tz text := 'Europe/Brussels';
  v_start_naive timestamp;
begin
  -- p_price is ignored: the header price is repriced server-side below.
  -- Authenticated/anon (PostgREST) must have a membership on p_company_id.
  -- service_role / edge supabaseAdmin / direct SQL skip this.
  if auth.role() in ('authenticated', 'anon') then
    if p_company_id is null
       or not (
         p_company_id in (select private.company_ids_for_user())
       )
    then
      return jsonb_build_object('error', 'UNAUTHORIZED');
    end if;
  end if;

  if p_location_id is not null
     and not exists (
       select 1
       from public.location loc
       where loc.id = p_location_id
         and loc.company_id = p_company_id
     )
  then
    return jsonb_build_object('error', 'INVALID_LOCATION');
  end if;

  select coalesce(
    (select loc.timezone from public.location loc where loc.id = p_location_id),
    (select loc.timezone from public.location loc where loc.company_id = p_company_id and loc.is_primary),
    'Europe/Brussels'
  ) into v_tz;

  if p_segments is null or jsonb_typeof(p_segments) <> 'array' or jsonb_array_length(p_segments) = 0 then
    return jsonb_build_object('error', 'NO_SEGMENTS');
  end if;

  if p_email is not null and btrim(p_email) <> '' then
    select c.id
      into v_client_id
    from public.client c
    where c.email = p_email;

    if v_client_id is null then
      begin
        insert into public.client (email, first_name, last_name, phone, updated_at)
        values (p_email, p_first_name, p_last_name, coalesce(p_phone, ''), now())
        returning id into v_client_id;
      exception
        when unique_violation then
          select c.id
            into v_client_id
          from public.client c
          where c.email = p_email;
      end;
    end if;

    if v_client_id is null then
      return jsonb_build_object('error', 'CLIENT_RESOLVE_FAILED');
    end if;

    update public.client
    set
      first_name = coalesce(nullif(first_name, ''), nullif(p_first_name, '')),
      last_name  = coalesce(nullif(last_name, ''), nullif(p_last_name, '')),
      phone      = coalesce(nullif(phone, ''), nullif(p_phone, '')),
      updated_at = now()
    where id = v_client_id;

  elsif p_client_id is not null then
    v_client_id := p_client_id;

    if coalesce(nullif(p_first_name, ''), nullif(p_last_name, ''), nullif(p_phone, '')) is not null then
      update public.client
      set
        first_name = coalesce(nullif(first_name, ''), nullif(p_first_name, '')),
        last_name  = coalesce(nullif(last_name, ''), nullif(p_last_name, '')),
        phone      = coalesce(nullif(phone, ''), nullif(p_phone, '')),
        updated_at = now()
      where id = v_client_id;
    end if;

  else
    insert into public.client (email, first_name, last_name, phone, updated_at)
    values (
      null,
      coalesce(nullif(p_first_name, ''), 'Walk-in'),
      coalesce(nullif(p_last_name, ''), 'Client'),
      coalesce(p_phone, ''),
      now()
    )
    returning id into v_client_id;
  end if;

  v_segment := p_segments -> 0;
  v_header_staff_id := coalesce(
    nullif(v_segment->>'staff_id', '')::uuid,
    p_staff_id
  );
  -- typed clock face of incoming ISO/fake-Z; segments use absolute occupancy
  v_start_naive := p_start at time zone 'UTC';
  v_cursor := timezone(v_tz, v_start_naive);
  v_client_end := v_cursor;

  insert into public.appointment (
    company_id, staff_id, client_id,
    price, notes, staff_notes,
    "start", "end", image_path,
    allow_overlap,
    location_id
  ) values (
    p_company_id,
    v_header_staff_id,
    v_client_id,
    p_price,
    p_notes,
    p_staff_notes,
    p_start at time zone 'UTC',
    p_end   at time zone 'UTC',
    p_image_path,
    true,
    p_location_id
  )
  returning id into v_appointment_id;

  insert into public.client_location (client_id, location_id)
  select v_client_id, a.location_id
  from public.appointment a
  where a.id = v_appointment_id
  on conflict (client_id, location_id) do nothing;

  for v_segment in select value from jsonb_array_elements(p_segments)
  loop
    v_variant_id := nullif(v_segment->>'service_variant_id', '')::uuid;
    v_service_id := nullif(v_segment->>'service_id', '')::uuid;
    v_segment_staff_id := coalesce(
      nullif(v_segment->>'staff_id', '')::uuid,
      p_staff_id
    );

    if v_variant_id is null or v_segment_staff_id is null then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_SEGMENT');
    end if;

    -- Same trust rules as public booking: variant must be bookable and is
    -- the source of truth for service_id and price.
    select sv.id, sv.service_id, sv.price, sv.price_net, sv.client_duration_minutes
      into v_variant
    from public.service_variant sv
    join public.service s on s.id = sv.service_id
    where sv.id = v_variant_id
      and sv.company_id = p_company_id
      and coalesce(sv.is_deleted, false) = false
      and coalesce(sv.is_active, false) = true
      and coalesce(s.is_deleted, false) = false
      and coalesce(s.is_active, false) = true;

    if v_variant.id is null then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_SERVICE_VARIANT');
    end if;

    v_service_id := v_variant.service_id;

    if not exists (
      select 1
      from public.staff st
      where st.id = v_segment_staff_id
        and st.company_id = p_company_id
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_STAFF');
    end if;

    if not exists (
      select 1
      from public.staff_service ss
      where ss.staff_id = v_segment_staff_id
        and ss.service_id = v_service_id
        and ss.company_id = p_company_id
        and (p_location_id is null or ss.location_id = p_location_id)
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'STAFF_NOT_QUALIFIED');
    end if;

    if p_location_id is not null and not exists (
      select 1
      from public.location_service ls
      where ls.location_id = p_location_id
        and ls.service_id = v_service_id
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'SERVICE_NOT_AT_LOCATION');
    end if;

    v_price := v_variant.price;
    v_price_net := v_variant.price_net;
    v_total_price := v_total_price + coalesce(v_variant.price, 0);
    v_seg_start := v_cursor;
    v_seg_client_end := v_cursor;

    select exists (
      select 1 from public.service_variant_phase p
      where p.service_variant_id = v_variant_id
    ) into v_has_phases;

    insert into public.appointment_segment (
      company_id, appointment_id, service_id, service_variant_id, staff_id,
      sequence, starts_at, ends_at, price, price_net, allow_overlap,
      location_id
    ) values (
      p_company_id, v_appointment_id, v_service_id, v_variant_id, v_segment_staff_id,
      v_sequence, v_seg_start, v_seg_start + interval '1 minute', v_price, v_price_net, true,
      p_location_id
    )
    returning id into v_segment_id;

    if v_has_phases then
      for v_phase in
        select sequence, phase_type, duration_minutes
        from public.service_variant_phase p
        where p.service_variant_id = v_variant_id
        order by sequence
      loop
        v_phase_start := v_cursor;
        v_phase_end := v_cursor + make_interval(mins => v_phase.duration_minutes::integer);

        insert into public.appointment_segment_phase (
          company_id, appointment_segment_id, staff_id,
          sequence, phase_type, starts_at, ends_at, allow_overlap,
          location_id
        ) values (
          p_company_id, v_segment_id, v_segment_staff_id,
          v_phase.sequence, v_phase.phase_type, v_phase_start, v_phase_end, true,
          p_location_id
        );

        if v_phase.phase_type in ('busy', 'free') then
          v_seg_client_end := v_phase_end;
          v_client_end := v_phase_end;
          v_client_minutes := v_client_minutes + v_phase.duration_minutes::integer;
        end if;

        v_cursor := v_phase_end;
      end loop;
    else
      v_phase_start := v_cursor;
      v_phase_end := v_cursor + make_interval(mins => coalesce(v_variant.client_duration_minutes, 0)::integer);
      if v_phase_end <= v_phase_start then
        delete from public.appointment where id = v_appointment_id;
        return jsonb_build_object('error', 'INVALID_SERVICE_VARIANT');
      end if;
      insert into public.appointment_segment_phase (
        company_id, appointment_segment_id, staff_id,
        sequence, phase_type, starts_at, ends_at, allow_overlap,
        location_id
      ) values (
        p_company_id, v_segment_id, v_segment_staff_id,
        0, 'busy', v_phase_start, v_phase_end, true,
        p_location_id
      );
      v_seg_client_end := v_phase_end;
      v_client_end := v_phase_end;
      v_client_minutes := v_client_minutes + coalesce(v_variant.client_duration_minutes, 0)::integer;
      v_cursor := v_phase_end;
    end if;

    update public.appointment_segment
    set ends_at = v_seg_client_end
    where id = v_segment_id;

    v_sequence := v_sequence + 1;
  end loop;

  v_end := v_client_end;

  -- Server-side reprice (see create_appointment).
  update public.appointment
  set
    "end" = v_end at time zone v_tz,
    price = v_total_price
  where id = v_appointment_id;

  return jsonb_build_object(
    'success', true,
    'id', v_appointment_id,
    'client_id', v_client_id
  );

exception
  when exclusion_violation then
    return jsonb_build_object('error', 'CONFLICT_DETECTED');
  when unique_violation then
    return jsonb_build_object('error', 'CONFLICT_DETECTED');
  when serialization_failure then
    return jsonb_build_object('error', 'CONCURRENCY_RETRY');
  when others then
    return jsonb_build_object('error', 'INTERNAL');
end;
$$;


ALTER FUNCTION "public"."create_appointment_staff"("p_company_id" "uuid", "p_staff_id" "uuid", "p_client_id" "uuid", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb", "p_staff_notes" "text", "p_email" "text", "p_first_name" "text", "p_last_name" "text", "p_phone" "text", "p_location_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_appointment_with_referral"("p_company_id" "uuid", "p_staff_id" "uuid", "p_email" "text", "p_first_name" "text", "p_last_name" "text", "p_phone" "text", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb", "p_referral_code" "text" DEFAULT NULL::"text", "p_location_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'private', 'pg_temp'
    AS $$
declare
  v_client_id uuid;
  v_client_was_created boolean := false;
  v_booking jsonb;
  v_appointment_id uuid;
  v_referral_code_id uuid;
  v_referrer_client_id uuid;
  v_existing_link boolean;
  v_link_location_id uuid;
begin
  -- p_price is ignored downstream: create_appointment reprices server-side.
  if p_referral_code is not null and btrim(p_referral_code) = '' then
    p_referral_code := null;
  end if;

  select c.id into v_client_id from public.client c where c.email = p_email;

  if v_client_id is null then
    insert into public.client (email, first_name, last_name, phone, updated_at)
    values (p_email, p_first_name, p_last_name, coalesce(p_phone, ''), now())
    returning id into v_client_id;
    v_client_was_created := true;
  else
    update public.client
    set
      first_name = coalesce(nullif(p_first_name, ''), first_name),
      last_name  = coalesce(nullif(p_last_name, ''), last_name),
      phone      = coalesce(nullif(p_phone, ''), phone),
      updated_at = now()
    where id = v_client_id;
  end if;

  select exists (
    select 1
    from public.client_location cl
    join public.location loc on loc.id = cl.location_id
    where cl.client_id = v_client_id
      and loc.company_id = p_company_id
  ) into v_existing_link;

  if p_referral_code is not null then
    select rc.id, rc.referrer_client_id
      into v_referral_code_id, v_referrer_client_id
    from public.referral_code rc
    where rc.company_id = p_company_id and rc.code = p_referral_code;

    if v_referral_code_id is null then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_INVALID');
    end if;

    if exists (select 1 from public.referral_code rc where rc.id = v_referral_code_id and rc.is_active = false) then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_INACTIVE');
    end if;

    if exists (select 1 from public.referral_code rc where rc.id = v_referral_code_id and rc.expires_at is not null and rc.expires_at <= now()) then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_EXPIRED');
    end if;

    if v_existing_link then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_NOT_NEW_CLIENT');
    end if;
  end if;

  v_booking := public.create_appointment(
    p_company_id := p_company_id,
    p_staff_id := p_staff_id,
    p_client_id := v_client_id,
    p_price := p_price,
    p_notes := p_notes,
    p_duration_in_minutes := p_duration_in_minutes,
    p_start := p_start,
    p_end := p_end,
    p_actual_start := p_actual_start,
    p_actual_end := p_actual_end,
    p_image_path := p_image_path,
    p_segments := p_segments,
    p_location_id := p_location_id
  );

  if (v_booking ? 'error') then
    if v_client_was_created then delete from public.client where id = v_client_id; end if;
    return v_booking;
  end if;

  v_appointment_id := (v_booking->>'id')::uuid;

  if v_appointment_id is null then
    if v_client_was_created then delete from public.client where id = v_client_id; end if;
    return jsonb_build_object('error', 'BOOKING_FAILED');
  end if;

  if p_referral_code is not null then
    begin
      insert into public.referral_redemption (
        company_id, referral_code_id, referrer_client_id, referred_client_id, appointment_id
      ) values (
        p_company_id, v_referral_code_id, v_referrer_client_id, v_client_id, v_appointment_id
      );
    exception
      when unique_violation then
        if v_client_was_created then delete from public.client where id = v_client_id; end if;
        return jsonb_build_object('error', 'REFERRAL_REDEMPTION_CONFLICT');
    end;
  end if;

  if not v_existing_link then
    v_link_location_id := coalesce(
      p_location_id,
      (
        select loc.id
        from public.location loc
        where loc.company_id = p_company_id
          and loc.is_primary
      )
    );

    if v_link_location_id is not null then
      insert into public.client_location (client_id, location_id)
      values (v_client_id, v_link_location_id)
      on conflict (client_id, location_id) do nothing;
    end if;
  end if;

  return jsonb_build_object('success', true, 'id', v_appointment_id, 'client_id', v_client_id);

exception
  when serialization_failure then
    return jsonb_build_object('error', 'CONCURRENCY_RETRY');
  when others then
    return jsonb_build_object('error', 'INTERNAL');
end;
$$;


ALTER FUNCTION "public"."create_appointment_with_referral"("p_company_id" "uuid", "p_staff_id" "uuid", "p_email" "text", "p_first_name" "text", "p_last_name" "text", "p_phone" "text", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb", "p_referral_code" "text", "p_location_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_location"("p_company_id" "uuid", "p_name" "text", "p_street" "text" DEFAULT NULL::"text", "p_city" "text" DEFAULT NULL::"text", "p_postal_code" "text" DEFAULT NULL::"text", "p_state" "text" DEFAULT NULL::"text", "p_country" "text" DEFAULT NULL::"text", "p_email" "text" DEFAULT NULL::"text", "p_image_url" "text" DEFAULT NULL::"text", "p_timezone" "text" DEFAULT NULL::"text", "p_slug" "text" DEFAULT NULL::"text", "p_is_active" boolean DEFAULT true, "p_is_listed" boolean DEFAULT false, "p_lat" double precision DEFAULT NULL::double precision, "p_lon" double precision DEFAULT NULL::double precision) RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
  select private.create_location(
    p_company_id,
    p_name,
    p_street,
    p_city,
    p_postal_code,
    p_state,
    p_country,
    p_email,
    p_image_url,
    p_timezone,
    p_slug,
    p_is_active,
    p_is_listed,
    p_lat,
    p_lon
  );
$$;


ALTER FUNCTION "public"."create_location"("p_company_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."create_location"("p_company_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) IS 'Owner/admin: create a non-primary location. Multi-location is always on. Copies address/timezone/geo from the primary unless overridden. is_listed false unless p_is_listed is true. Does not copy location_service / staff_service.';



CREATE OR REPLACE FUNCTION "public"."discard_salon_setup"("p_setup_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_setup public.company_setup;
  v_company uuid;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if p_setup_id is null then
    raise exception 'Setup draft not found' using errcode = '42501';
  end if;

  select * into v_setup
  from public.company_setup
  where id = p_setup_id
  for update;

  if not found then
    raise exception 'Setup draft not found' using errcode = '42501';
  end if;
  if v_setup.status <> 'in_progress' or not private.setup_editor_allowed(v_setup) then
    raise exception 'Setup draft not found' using errcode = '42501';
  end if;

  v_company := v_setup.company_id;

  if exists (select 1 from public.appointment a where a.company_id = v_company)
    or exists (select 1 from public."order" o where o.company_id = v_company)
    or exists (select 1 from public.service sv where sv.company_id = v_company)
    or exists (
      select 1
      from public.staff s
      where s.company_id = v_company
        and s.user_id is distinct from v_uid
    )
  then
    raise exception 'This salon already has business data and cannot be discarded';
  end if;

  begin
    delete from public.staff where company_id = v_company;
    delete from public.company where id = v_company;
  exception
    when foreign_key_violation then
      raise exception 'This salon already has business data and cannot be discarded';
  end;

  return jsonb_build_object('discarded', true);
end;
$$;


ALTER FUNCTION "public"."discard_salon_setup"("p_setup_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."discard_salon_setup"("p_setup_id" "uuid") IS 'Deletes an unfinished draft company when it has no appointments, orders, services, or other people.';



CREATE OR REPLACE FUNCTION "public"."enqueue_appointment_confirmation"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pgflow', 'pg_temp'
    AS $$
begin
  perform pgflow.start_flow(
    flow_slug => 'appointment_created',
    input => jsonb_build_object('appointmentId', new_appointments.id)
  )
  from new_appointments;

  return null;
end;
$$;


ALTER FUNCTION "public"."enqueue_appointment_confirmation"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enqueue_appointment_update"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pgflow', 'pg_temp'
    AS $$
begin
  perform pgflow.start_flow(
    flow_slug => 'appointment_updated',
    input => jsonb_build_object(
      'appointmentId', n.id,
      'kind', case
        when o.is_canceled is not true and n.is_canceled is true then 'cancellation'
        else 'update'
      end
    )
  )
  from new_appointments n
  join old_appointments o on o.id = n.id
  where not (o.reminder_sent is not true and n.reminder_sent is true)
    and (
      (o.is_canceled is not true and n.is_canceled is true)
      or (
        n.is_canceled is not true
        and coalesce(n."end", n.start) >= now()
        and (
          o.start is distinct from n.start
          or o."end" is distinct from n."end"
          or o.staff_id is distinct from n.staff_id
          or o.location_id is distinct from n.location_id
        )
      )
    );

  return null;
end;
$$;


ALTER FUNCTION "public"."enqueue_appointment_update"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enqueue_order_item_created"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pgflow', 'pg_temp'
    AS $$
begin
  perform pgflow.start_flow(
    flow_slug => 'order_item_created',
    input => jsonb_build_object(
      'orderItemId', new_order_items.id,
      'orderId', new_order_items.order_id,
      'companyId', new_order_items.company_id,
      'productId', new_order_items.product_id,
      'quantity', new_order_items.quantity
    )
  )
  from new_order_items;

  return null;
end;
$$;


ALTER FUNCTION "public"."enqueue_order_item_created"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enqueue_order_item_deleted"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pgflow', 'pg_temp'
    AS $$
begin
  perform pgflow.start_flow(
    flow_slug => 'order_item_deleted',
    input => jsonb_build_object(
      'orderItemId', old_order_items.id,
      'orderId', old_order_items.order_id,
      'companyId', old_order_items.company_id,
      'productId', old_order_items.product_id,
      'quantity', old_order_items.quantity
    )
  )
  from old_order_items;

  return null;
end;
$$;


ALTER FUNCTION "public"."enqueue_order_item_deleted"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enqueue_order_item_updated"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pgflow', 'pg_temp'
    AS $$
begin
  perform pgflow.start_flow(
    flow_slug => 'order_item_updated',
    input => jsonb_build_object(
      'orderItemId', n.id,
      'orderId', n.order_id,
      'companyId', n.company_id,
      'oldProductId', o.product_id,
      'oldQuantity', o.quantity,
      'newProductId', n.product_id,
      'newQuantity', n.quantity
    )
  )
  from new_order_items n
  join old_order_items o on o.id = n.id;

  return null;
end;
$$;


ALTER FUNCTION "public"."enqueue_order_item_updated"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enqueue_payment_created"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pgflow', 'pg_temp'
    AS $$
begin
  perform pgflow.start_flow(
    flow_slug => 'payment_created',
    input => jsonb_build_object(
      'orderId', new_payments.order_id,
      'companyId', new_payments.company_id
    )
  )
  from new_payments
  where new_payments.order_id is not null;

  return null;
end;
$$;


ALTER FUNCTION "public"."enqueue_payment_created"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enqueue_payment_deleted"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pgflow', 'pg_temp'
    AS $$
begin
  perform pgflow.start_flow(
    flow_slug => 'payment_deleted',
    input => jsonb_build_object(
      'orderId', old_payments.order_id,
      'companyId', old_payments.company_id
    )
  )
  from old_payments
  where old_payments.order_id is not null;

  return null;
end;
$$;


ALTER FUNCTION "public"."enqueue_payment_deleted"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enqueue_payment_updated"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pgflow', 'pg_temp'
    AS $$
begin
  perform pgflow.start_flow(
    flow_slug => 'payment_updated',
    input => jsonb_build_object(
      'orderId', changed.order_id,
      'companyId', changed.company_id
    )
  )
  from (
    select n.order_id, n.company_id
    from new_payments n
    where n.order_id is not null
    union
    select o.order_id, o.company_id
    from old_payments o
    join new_payments n on n.id = o.id
    where o.order_id is not null
      and o.order_id is distinct from n.order_id
  ) changed;

  return null;
end;
$$;


ALTER FUNCTION "public"."enqueue_payment_updated"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_salon_setup"("p_setup_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_setup public.company_setup;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  if p_setup_id is not null then
    select * into v_setup
    from public.company_setup
    where id = p_setup_id;
    if not found then
      return null;
    end if;
    if v_setup.status <> 'in_progress' or not private.setup_editor_allowed(v_setup) then
      return null;
    end if;
    return private.salon_setup_payload(v_setup);
  end if;

  select count(*) into v_count
  from public.company_setup
  where user_id = v_uid
    and status = 'in_progress';

  if v_count = 0 then
    return null;
  end if;
  if v_count > 1 then
    raise exception 'Choose a setup draft';
  end if;

  select * into v_setup
  from public.company_setup
  where user_id = v_uid
    and status = 'in_progress';
  return private.salon_setup_payload(v_setup);
end;
$$;


ALTER FUNCTION "public"."get_salon_setup"("p_setup_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."has_company_permission"("perm" "text", "company_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select private.has_company_permission(perm, company_id);
$$;


ALTER FUNCTION "public"."has_company_permission"("perm" "text", "company_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."has_company_permission"("perm" "text", "company_id" "uuid") IS 'Company-scoped permission. Scope always required. Delegates to private.has_company_permission.';



CREATE OR REPLACE FUNCTION "public"."has_permission"("perm" "text", "location_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select private.has_permission(perm, location_id);
$$;


ALTER FUNCTION "public"."has_permission"("perm" "text", "location_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."has_permission"("perm" "text", "location_id" "uuid") IS 'Location-scoped permission. Scope always required. Delegates to private.has_permission.';



CREATE OR REPLACE FUNCTION "public"."has_permission_for_company"("perm" "text", "company_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select private.has_permission_for_company(perm, company_id);
$$;


ALTER FUNCTION "public"."has_permission_for_company"("perm" "text", "company_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."has_permission_for_company"("perm" "text", "company_id" "uuid") IS 'Permission on company or any of its locations. Delegates to private.has_permission_for_company.';



CREATE OR REPLACE FUNCTION "public"."marketplace_auth_email_status"("p_email" "text") RETURNS TABLE("account_exists" boolean, "has_password" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'auth', 'pg_temp'
    AS $$
  select
    count(*) > 0,
    coalesce(bool_or(coalesce(u.encrypted_password, '') <> ''), false)
  from auth.users u
  where lower(u.email) = lower(trim(p_email))
    and u.deleted_at is null
$$;


ALTER FUNCTION "public"."marketplace_auth_email_status"("p_email" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."marketplace_link_customer"("p_user_id" "uuid", "p_email" "text", "p_first_name" "text", "p_last_name" "text", "p_phone" "text") RETURNS TABLE("client_count" integer, "appointment_count" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
declare
  v_email text := lower(trim(p_email));
begin
  if p_user_id is null or coalesce(v_email, '') = '' then
    raise exception 'user id and email are required';
  end if;

  update client c
  set user_id = p_user_id,
      updated_at = now()
  where lower(c.email) = v_email
    and c.user_id is null;

  update client c
  set first_name = coalesce(nullif(trim(c.first_name), ''), p_first_name),
      last_name = coalesce(nullif(trim(c.last_name), ''), p_last_name),
      phone = coalesce(nullif(trim(c.phone), ''), p_phone),
      updated_at = now()
  where c.user_id = p_user_id;

  if not exists (select 1 from client c where c.user_id = p_user_id) then
    insert into client (email, first_name, last_name, phone, user_id)
    values (v_email, p_first_name, p_last_name, p_phone, p_user_id)
    on conflict (email) do nothing;
  end if;

  return query
  select
    (select count(*)::integer from client c where c.user_id = p_user_id),
    (
      select count(*)::integer
      from appointment a
      join client c on c.id = a.client_id
      where c.user_id = p_user_id
    );
end
$$;


ALTER FUNCTION "public"."marketplace_link_customer"("p_user_id" "uuid", "p_email" "text", "p_first_name" "text", "p_last_name" "text", "p_phone" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."marketplace_location"("p_slug" "text", "p_locale" "text" DEFAULT 'nl'::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    SET "statement_timeout" TO '2s'
    AS $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_locale text := lower(left(btrim(coalesce(p_locale, 'nl')), 2));
  v_result jsonb;
begin
  if v_slug = '' or length(v_slug) > 80 then
    raise exception 'slug is invalid' using errcode = '22023';
  end if;
  if v_locale not in ('nl', 'fr', 'de', 'en', 'pt') then
    v_locale := 'nl';
  end if;

  select jsonb_build_object(
    'location', jsonb_build_object(
      'locationId', l.id,
      'companyId', l.company_id,
      'name', l.name,
      'slug', l.slug,
      'description', l.marketplace_description,
      'imageUrl', l.image_url,
      'images', coalesce((
        select jsonb_agg(m.storage_path order by m.sort_order, m.id)
        from public.marketplace_media m
        where m.location_id = l.id
          and m.type = 'IMAGE'
      ), '[]'::jsonb),
      'street', l.street,
      'postalCode', l.postal_code,
      'city', l.city,
      'country', l.country,
      'lat', case when l.geo_location is null then null else st_y(l.geo_location::geometry)::float8 end,
      'lng', case when l.geo_location is null then null else st_x(l.geo_location::geometry)::float8 end,
      'timezone', l.timezone,
      'likeCount', (
        select count(*)::int
        from public.marketplace_location_like k
        where k.location_id = l.id
      ),
      'phone', l.marketplace_phone,
      'website', l.marketplace_website,
      'instagram', l.marketplace_instagram,
      'openingHours', l.marketplace_opening_hours,
      'rating', s.rating,
      'reviewCount', coalesce(s.review_count, 0)
    ),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'name', coalesce((
          select nullif(btrim(t.name), '')
          from public.marketplace_category_translation t
          where t.marketplace_category_id = c.id
            and t.locale = v_locale
          limit 1
        ), c.name),
        'slug', c.slug
      ) order by c.sort_order)
      from public.marketplace_category c
      where c.is_active
        and c.id in (
          select lmc.marketplace_category_id
          from public.location_marketplace_category lmc
          where lmc.location_id = l.id
        )
    ), '[]'::jsonb),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
        'serviceId', svc.id,
        'name', coalesce((
          select nullif(btrim(t.name), '')
          from public.service_translation t
          where t.service_id = svc.id
            and t.locale = v_locale
          limit 1
        ), svc.name),
        'description', coalesce((
          select nullif(btrim(t.description), '')
          from public.service_translation t
          where t.service_id = svc.id
            and t.locale = v_locale
          limit 1
        ), svc.description),
        'variants', coalesce((
          select jsonb_agg(jsonb_build_object(
            'serviceVariantId', v.id,
            'name', coalesce((
              select nullif(btrim(t.name), '')
              from public.service_variant_translation t
              where t.service_variant_id = v.id
                and t.locale = v_locale
              limit 1
            ), v.name),
            'price', v.price,
            'durationMinutes', v.client_duration_minutes
          ) order by v.display_order nulls last, v.id)
          from public.service_variant v
          where v.service_id = svc.id
            and coalesce(v.is_deleted, false) = false
            and coalesce(v.is_active, true) = true
        ), '[]'::jsonb)
      ) order by svc.display_order nulls last, svc.name)
      from public.location_service ls
      join public.service svc on svc.id = ls.service_id
      where ls.location_id = l.id
        and coalesce(svc.is_deleted, false) = false
        and coalesce(svc.is_active, true) = true
        and svc.is_marketplace_visible
    ), '[]'::jsonb)
  )
  into v_result
  from public.location l
  left join public.marketplace_search_location s on s.location_id = l.id
  where lower(l.slug) = v_slug
    and l.is_listed
    and l.is_active
  limit 1;

  return v_result;
end;
$$;


ALTER FUNCTION "public"."marketplace_location"("p_slug" "text", "p_locale" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."marketplace_my_appointments"("p_limit" integer DEFAULT 50, "p_before" timestamp without time zone DEFAULT NULL::timestamp without time zone) RETURNS TABLE("id" "uuid", "starts_at" timestamp without time zone, "ends_at" timestamp without time zone, "status" "text", "is_canceled" boolean, "price" numeric, "location_id" "uuid", "location_name" "text", "location_slug" "text", "location_city" "text", "location_image_url" "text", "services" "text"[])
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'private', 'pg_temp'
    AS $$
  select
    a.id,
    a.start,
    a."end",
    a.status,
    a.is_canceled,
    a.price,
    a.location_id,
    loc.name,
    loc.slug,
    loc.city,
    loc.image_url,
    coalesce(
      (
        select array_agg(s.name order by seg.sequence)
        from appointment_segment seg
        join service s on s.id = seg.service_id
        where seg.appointment_id = a.id
      ),
      '{}'::text[]
    )
  from appointment a
  join location loc on loc.id = a.location_id
  where a.client_id in (select private.client_ids_for_user())
    and (p_before is null or a.start < p_before)
  order by a.start desc
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
$$;


ALTER FUNCTION "public"."marketplace_my_appointments"("p_limit" integer, "p_before" timestamp without time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."marketplace_search"("p_q" "text" DEFAULT NULL::"text", "p_category_ids" "uuid"[] DEFAULT NULL::"uuid"[], "p_lat" double precision DEFAULT NULL::double precision, "p_lng" double precision DEFAULT NULL::double precision, "p_radius_km" double precision DEFAULT NULL::double precision, "p_min_lng" double precision DEFAULT NULL::double precision, "p_min_lat" double precision DEFAULT NULL::double precision, "p_max_lng" double precision DEFAULT NULL::double precision, "p_max_lat" double precision DEFAULT NULL::double precision, "p_cursor_score" double precision DEFAULT NULL::double precision, "p_cursor_location_id" "uuid" DEFAULT NULL::"uuid", "p_limit" integer DEFAULT 20) RETURNS TABLE("location_id" "uuid", "company_id" "uuid", "name" "text", "slug" "text", "image_url" "text", "image_paths" json, "city" "text", "address" "text", "lat" double precision, "lng" double precision, "distance_km" double precision, "category_ids" "uuid"[], "treatments" "jsonb", "rating" numeric, "review_count" integer, "like_count" integer, "score" double precision)
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    SET "statement_timeout" TO '2s'
    AS $$
declare
  v_q text := lower(regexp_replace(btrim(coalesce(p_q, '')), '\s+', ' ', 'g'));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_has_q boolean := length(v_q) > 0;
  v_tokens text[] := case
    when length(v_q) > 0 then string_to_array(v_q, ' ')
    else '{}'::text[]
  end;
  v_token_count integer := coalesce(cardinality(v_tokens), 0);
  v_category_count integer := coalesce(cardinality(p_category_ids), 0);
  v_has_categories boolean := v_category_count > 0;
  v_has_center boolean := p_lat is not null or p_lng is not null;
  v_has_bbox boolean := p_min_lng is not null
    or p_min_lat is not null
    or p_max_lng is not null
    or p_max_lat is not null;
  v_radius_m double precision := coalesce(p_radius_km, 25) * 1000;
  v_pattern text;
begin
  if length(v_q) > 80 then
    raise exception 'q is too long' using errcode = '22023';
  end if;
  if v_category_count > 11 then
    raise exception 'too many categories' using errcode = '22023';
  end if;
  if p_radius_km is not null and (p_radius_km <= 0 or p_radius_km > 200) then
    raise exception 'radius is out of range' using errcode = '22023';
  end if;
  if v_has_center and (p_lat is null or p_lng is null) then
    raise exception 'center needs lat and lng' using errcode = '22023';
  end if;
  if v_has_center and (p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180) then
    raise exception 'center is out of range' using errcode = '22023';
  end if;
  if v_has_bbox and (
    p_min_lng is null or p_min_lat is null or p_max_lng is null or p_max_lat is null
  ) then
    raise exception 'bbox needs four edges' using errcode = '22023';
  end if;
  if v_has_bbox and (
    p_min_lng < -180 or p_max_lng > 180 or p_min_lat < -90 or p_max_lat > 90
    or p_min_lng >= p_max_lng or p_min_lat >= p_max_lat
  ) then
    raise exception 'bbox is out of range' using errcode = '22023';
  end if;
  if (p_cursor_score is null) <> (p_cursor_location_id is null) then
    raise exception 'cursor is incomplete' using errcode = '22023';
  end if;
  if not v_has_q and not v_has_categories and not v_has_center and not v_has_bbox then
    raise exception 'provide bbox, center, category ids, or q' using errcode = '22023';
  end if;

  -- ranking.ts MIN_STRICT_WORD_SIMILARITY. Greater-than, so 0.4 itself does not match.
  perform set_config('pg_trgm.strict_word_similarity_threshold', '0.4', true);

  v_pattern := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
  select
    page.location_id,
    page.company_id,
    page.name,
    page.slug,
    page.image_url,
    coalesce(media.paths, '[]'::json) as image_paths,
    page.city,
    page.address,
    page.lat,
    page.lng,
    page.distance_km,
    page.category_ids,
    page.treatments,
    page.rating,
    page.review_count,
    page.like_count,
    page.score
  from (
    select
      ranked.location_id,
      ranked.company_id,
      ranked.name,
      ranked.slug,
      ranked.image_url,
      ranked.city,
      ranked.address,
      ranked.lat,
      ranked.lng,
      ranked.distance_km,
      ranked.category_ids,
      ranked.treatments,
      ranked.rating,
      ranked.review_count,
      ranked.like_count,
      ranked.score
    from (
      select
        m.location_id,
        m.company_id,
        m.name,
        m.slug,
        m.image_url,
        m.city,
        m.address,
        st_y(m.coordinates::geometry)::float8 as lat,
        st_x(m.coordinates::geometry)::float8 as lng,
        case
          when v_has_center then st_distance(
            m.coordinates,
            st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography
          ) / 1000.0
          else null
        end as distance_km,
        m.category_ids,
        m.treatments,
        m.rating,
        m.review_count,
        m.like_count,
        round((
          case
            when v_has_q then
              10::float8 * ts_rank_cd(m.search_vector, plainto_tsquery('simple', v_q))
              + 6::float8 * extensions.word_similarity(v_q, m.search_text)
            else 0::float8
          end
          + case
            when v_has_center then 3::float8 * (1.0 / (1.0 + (
              st_distance(
                m.coordinates,
                st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography
              ) / 1000.0
            )))
            else 0::float8
          end
          + 2::float8 * (coalesce(m.rating, 0) / 5.0)
          + 0.25::float8 * ln(1 + m.review_count)
          + 0.35::float8 * ln(1 + m.like_count)
        )::numeric, 6)::float8 as score
      from public.marketplace_search_location m
      where (
          not v_has_bbox
          or v_has_q
          or st_intersects(
            m.coordinates,
            st_makeenvelope(p_min_lng, p_min_lat, p_max_lng, p_max_lat, 4326)::geography
          )
        )
        and (
          not v_has_center
          or v_has_q
          or st_dwithin(
            m.coordinates,
            st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography,
            v_radius_m
          )
        )
        and (not v_has_categories or m.category_ids && p_category_ids)
        and (
          not v_has_q
          or m.search_vector @@ plainto_tsquery('simple', v_q)
          or m.search_text ilike v_pattern escape '\'
          or (
            v_token_count = 1
            and char_length(v_tokens[1]) >= 4
            and v_tokens[1] operator(extensions.<<%) m.search_text
          )
          or (
            v_token_count = 2
            and (
              m.search_vector @@ plainto_tsquery('simple', v_tokens[1])
              or (
                char_length(v_tokens[1]) >= 4
                and v_tokens[1] operator(extensions.<<%) m.search_text
              )
            )
            and (
              m.search_vector @@ plainto_tsquery('simple', v_tokens[2])
              or (
                char_length(v_tokens[2]) >= 4
                and v_tokens[2] operator(extensions.<<%) m.search_text
              )
            )
          )
          or (
            v_token_count = 3
            and (
              m.search_vector @@ plainto_tsquery('simple', v_tokens[1])
              or (
                char_length(v_tokens[1]) >= 4
                and v_tokens[1] operator(extensions.<<%) m.search_text
              )
            )
            and (
              m.search_vector @@ plainto_tsquery('simple', v_tokens[2])
              or (
                char_length(v_tokens[2]) >= 4
                and v_tokens[2] operator(extensions.<<%) m.search_text
              )
            )
            and (
              m.search_vector @@ plainto_tsquery('simple', v_tokens[3])
              or (
                char_length(v_tokens[3]) >= 4
                and v_tokens[3] operator(extensions.<<%) m.search_text
              )
            )
          )
          or (
            v_token_count = 4
            and (
              m.search_vector @@ plainto_tsquery('simple', v_tokens[1])
              or (
                char_length(v_tokens[1]) >= 4
                and v_tokens[1] operator(extensions.<<%) m.search_text
              )
            )
            and (
              m.search_vector @@ plainto_tsquery('simple', v_tokens[2])
              or (
                char_length(v_tokens[2]) >= 4
                and v_tokens[2] operator(extensions.<<%) m.search_text
              )
            )
            and (
              m.search_vector @@ plainto_tsquery('simple', v_tokens[3])
              or (
                char_length(v_tokens[3]) >= 4
                and v_tokens[3] operator(extensions.<<%) m.search_text
              )
            )
            and (
              m.search_vector @@ plainto_tsquery('simple', v_tokens[4])
              or (
                char_length(v_tokens[4]) >= 4
                and v_tokens[4] operator(extensions.<<%) m.search_text
              )
            )
          )
        )
    ) ranked
    where p_cursor_score is null
      or ranked.score < p_cursor_score
      or (ranked.score = p_cursor_score and ranked.location_id > p_cursor_location_id)
    order by ranked.score desc, ranked.location_id asc
    limit v_limit + 1
  ) page
  left join lateral (
    select json_agg(picked.storage_path order by picked.sort_order, picked.id) as paths
    from (
      select mm.storage_path, mm.sort_order, mm.id
      from public.marketplace_media mm
      where mm.location_id = page.location_id
        and mm.type = 'IMAGE'
      order by mm.sort_order, mm.id
      limit 5
    ) picked
  ) media on true
  order by page.score desc, page.location_id asc;
end;
$$;


ALTER FUNCTION "public"."marketplace_search"("p_q" "text", "p_category_ids" "uuid"[], "p_lat" double precision, "p_lng" double precision, "p_radius_km" double precision, "p_min_lng" double precision, "p_min_lat" double precision, "p_max_lng" double precision, "p_max_lat" double precision, "p_cursor_score" double precision, "p_cursor_location_id" "uuid", "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."my_company_ids"() RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select c.id
  from public.company c
  where c.setup_status = 'established'
    and c.id in (select private.company_ids_for_user());
$$;


ALTER FUNCTION "public"."my_company_ids"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."my_company_ids"() IS 'Authenticated caller''s company ids from memberships. Replaces JWT app_metadata.company_ids.';



CREATE OR REPLACE FUNCTION "public"."my_location_ids"() RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select l.id
  from public.location l
  join public.company c on c.id = l.company_id
  where c.setup_status = 'established'
    and l.id in (select private.location_ids_for_user());
$$;


ALTER FUNCTION "public"."my_location_ids"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."my_location_ids"() IS 'Authenticated caller''s location ids from memberships (location rows + company-owned locations).';



CREATE TABLE IF NOT EXISTS "public"."location" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text",
    "country" "text",
    "state" "text",
    "city" "text",
    "postal_code" "text",
    "street" "text",
    "geo_location" "public"."geography"(Point,4326),
    "email" "text",
    "image_url" "text",
    "timezone" "text" DEFAULT 'Europe/Brussels'::"text" NOT NULL,
    "is_primary" boolean DEFAULT false NOT NULL,
    "is_listed" boolean DEFAULT false NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "marketplace_description" "text",
    "marketplace_published_at" timestamp with time zone,
    "marketplace_phone" "text",
    "marketplace_website" "text",
    "marketplace_instagram" "text",
    "marketplace_opening_hours" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    CONSTRAINT "location_listed_requires_slug" CHECK (((NOT "is_listed") OR (("slug" IS NOT NULL) AND ("btrim"("slug") <> ''::"text")))),
    CONSTRAINT "location_marketplace_instagram_check" CHECK ((("marketplace_instagram" IS NULL) OR (("char_length"("marketplace_instagram") <= 300) AND ("marketplace_instagram" ~* '^https?://'::"text")))),
    CONSTRAINT "location_marketplace_opening_hours_check" CHECK (("jsonb_typeof"("marketplace_opening_hours") = 'array'::"text")),
    CONSTRAINT "location_marketplace_phone_check" CHECK ((("marketplace_phone" IS NULL) OR (("char_length"("btrim"("marketplace_phone")) >= 1) AND ("char_length"("btrim"("marketplace_phone")) <= 40)))),
    CONSTRAINT "location_marketplace_website_check" CHECK ((("marketplace_website" IS NULL) OR (("char_length"("marketplace_website") <= 300) AND ("marketplace_website" ~* '^https?://'::"text")))),
    CONSTRAINT "location_timezone_nonempty" CHECK (("timezone" <> ''::"text"))
);


ALTER TABLE "public"."location" OWNER TO "postgres";


COMMENT ON TABLE "public"."location" IS 'Place of work (address, geo, IANA timezone, listing). company stays brand/billing/Stripe. Phase 1: is_listed default false, no anon policy.';



COMMENT ON COLUMN "public"."location"."slug" IS 'Public booking and marketplace path segment. Unique per company today (location_company_id_slug_key). Listed slugs are also globally unique, case-insensitive, via location_listed_slug_key.';



COMMENT ON COLUMN "public"."location"."geo_location" IS 'WGS84 point. Marketplace search copies this onto marketplace_search_location.coordinates. A location with no geo_location can still be listed but is not inserted into the search projection.';



COMMENT ON COLUMN "public"."location"."timezone" IS 'IANA zone, not null. appointment.start/end stay timestamp without time zone in this cut.';



COMMENT ON COLUMN "public"."location"."is_primary" IS 'Exactly one true per company. Resolves legacy company.slug booking URLs until the tenant picks.';



COMMENT ON COLUMN "public"."location"."is_listed" IS 'Marketplace publish flag. Reuses the existing column; there is no is_marketplace_published. Default false. The search projection is a separate table and does not mirror this flag as its own column.';



COMMENT ON COLUMN "public"."location"."marketplace_description" IS 'Consumer-facing blurb for the marketplace profile. Not the internal company notes. Null until the salon writes one. Not in the anon column grant on location.';



COMMENT ON COLUMN "public"."location"."marketplace_published_at" IS 'When this location last became listed. Nullable. Not maintained by a trigger (no new functions). The marketplace sync edge function sets it.';



COMMENT ON COLUMN "public"."location"."marketplace_phone" IS 'Public phone shown on the marketplace profile. Null until the salon sets one.';



COMMENT ON COLUMN "public"."location"."marketplace_website" IS 'Public website URL for sameAs. Null until the salon sets one.';



COMMENT ON COLUMN "public"."location"."marketplace_instagram" IS 'Public Instagram URL for sameAs. Null until the salon sets one.';



COMMENT ON COLUMN "public"."location"."marketplace_opening_hours" IS 'Public opening hours as a JSON array of {day, opens, closes}. day is 1 (Monday) through 7 (Sunday). opens and closes are HH:MM or null when that day is closed. An empty array means the salon has not set hours.';



CREATE OR REPLACE FUNCTION "public"."my_locations"() RETURNS SETOF "public"."location"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select l.*
  from public.location l
  where l.id in (select private.location_ids_for_user());
$$;


ALTER FUNCTION "public"."my_locations"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."my_locations"() IS 'Location rows the caller can see: active location_membership plus every location of companies where they have company_membership (owner/admin). Includes inactive locations so an owner can reopen/close shops.';



CREATE OR REPLACE FUNCTION "public"."my_memberships"() RETURNS TABLE("source" "text", "company_id" "uuid", "location_id" "uuid", "role_id" "uuid", "role_name" "text", "role_scope" "text", "is_active" boolean)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select
    'company'::text as source,
    cm.company_id,
    null::uuid as location_id,
    cm.role_id,
    r.name as role_name,
    r.scope as role_scope,
    true as is_active
  from company_membership cm
  join role r on r.id = cm.role_id
  join company c on c.id = cm.company_id
  where cm.user_id = (select auth.uid())
    and c.setup_status = 'established'
  union all
  select
    'location'::text,
    loc.company_id,
    lm.location_id,
    lm.role_id,
    r.name,
    r.scope,
    lm.is_active
  from location_membership lm
  join location loc on loc.id = lm.location_id
  join company c on c.id = loc.company_id
  join role r on r.id = lm.role_id
  where lm.user_id = (select auth.uid())
    and lm.is_active
    and c.setup_status = 'established';
$$;


ALTER FUNCTION "public"."my_memberships"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."my_memberships"() IS 'Authenticated caller''s company_membership + active location_membership rows with role names.';



CREATE OR REPLACE FUNCTION "public"."nearby_companies"("user_lat" double precision, "user_lon" double precision, "radius_m" integer DEFAULT 5000) RETURNS TABLE("id" "uuid", "name" "text", "street" "text", "postal_code" "text", "city" "text", "latitude" double precision, "longitude" double precision, "distance_m" double precision)
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions', 'pg_temp'
    AS $$
BEGIN
  RETURN QUERY
  SELECT
    c.id,
    c.name,
    c.street,
    c.postal_code,
    c.city,
    ST_Y(c.geo_location::geometry)::float AS latitude,
    ST_X(c.geo_location::geometry)::float AS longitude,
    ST_Distance(
      c.geo_location::geography,
      ST_SetSRID(ST_MakePoint(user_lon, user_lat), 4326)::geography
    ) AS distance_m
  FROM company c
  WHERE ST_DWithin(
    c.geo_location::geography, 
    ST_SetSRID(ST_MakePoint(user_lon, user_lat), 4326)::geography, 
    radius_m
  )
  ORDER BY distance_m ASC;
END;
$$;


ALTER FUNCTION "public"."nearby_companies"("user_lat" double precision, "user_lon" double precision, "radius_m" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."nearby_companies_v2"("user_lat" double precision, "user_lon" double precision, "radius_m" double precision, "search_term" "text" DEFAULT NULL::"text") RETURNS TABLE("id" "uuid", "name" "text", "street" "text", "postal_code" "text", "city" "text", "latitude" double precision, "longitude" double precision, "distance_m" double precision)
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions', 'pg_temp'
    AS $$
BEGIN
  RETURN QUERY
  SELECT
    c.id,
    c.name,
    c.street,
    c.postal_code,
    c.city,
    ST_Y(c.geo_location::geometry)::float AS latitude,
    ST_X(c.geo_location::geometry)::float AS longitude,
    ST_Distance(
      c.geo_location::geography,
      ST_SetSRID(ST_MakePoint(user_lon, user_lat), 4326)::geography
    )::float AS distance_m
  FROM company c
  WHERE ST_DWithin(
    c.geo_location::geography,
    ST_SetSRID(ST_MakePoint(user_lon, user_lat), 4326)::geography,
    radius_m
  )
  AND (
    search_term IS NULL
    OR LOWER(c.name) LIKE '%' || LOWER(search_term) || '%'
  )
  ORDER BY distance_m ASC;
END;
$$;


ALTER FUNCTION "public"."nearby_companies_v2"("user_lat" double precision, "user_lon" double precision, "radius_m" double precision, "search_term" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."save_salon_setup"("p_step" integer, "p_payload" "jsonb" DEFAULT '{}'::"jsonb", "p_setup_id" "uuid" DEFAULT NULL::"uuid", "p_idempotency_key" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_meta jsonb;
  v_confirmed boolean;
  v_setup public.company_setup;
  v_company_id uuid;
  v_location_id uuid;
  v_name text;
  v_website text;
  v_categories text[];
  v_team text;
  v_software text;
  v_street text;
  v_city text;
  v_country text;
  v_postal text;
  v_state text;
  v_timezone text;
  v_address jsonb;
  v_hours jsonb;
  v_full text;
  v_first text;
  v_last text;
  v_staff_id uuid;
  v_owner_role uuid;
  v_stylist_role uuid;
  v_loaded boolean := false;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if p_step is null or p_step < 1 or p_step > 6 then
    raise exception 'Invalid setup step';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid setup payload';
  end if;
  if octet_length(p_payload::text) > 20000 then
    raise exception 'Setup payload is too large';
  end if;
  if p_idempotency_key is not null
    and p_idempotency_key !~ '^[A-Za-z0-9_-]{8,80}$' then
    raise exception 'Invalid setup request';
  end if;

  select u.email, u.raw_user_meta_data, u.email_confirmed_at is not null
  into v_email, v_meta, v_confirmed
  from auth.users u
  where u.id = v_uid;

  if v_confirmed is not true then
    raise exception 'Confirm your email before setting up a salon';
  end if;

  if p_setup_id is not null then
    select * into v_setup
    from public.company_setup
    where id = p_setup_id
    for update;
    if not found then
      raise exception 'Setup draft not found' using errcode = '42501';
    end if;
    if not private.setup_editor_allowed(v_setup) then
      raise exception 'Setup draft not found' using errcode = '42501';
    end if;
    v_loaded := true;
  elsif p_idempotency_key is not null then
    select * into v_setup
    from public.company_setup
    where user_id = v_uid
      and idempotency_key = p_idempotency_key
    for update;
    v_loaded := found;
  end if;

  if v_loaded and v_setup.status = 'completed' then
    raise exception 'Setup is already complete';
  end if;

  if not v_loaded then
    if p_step <> 1 then
      raise exception 'Start setup at step 1';
    end if;
    if p_idempotency_key is null then
      raise exception 'Invalid setup request';
    end if;

    v_name := private.json_text(p_payload->'businessName', 240);
    v_website := private.json_text(p_payload->'website', 500);
    if v_name = '' then
      raise exception 'Business name is required';
    end if;

    begin
      insert into public.company (name, email, website, setup_status)
      values (v_name, v_email, nullif(v_website, ''), 'in_setup')
      returning id into v_company_id;

      insert into public.company_setup (
        user_id,
        company_id,
        current_step,
        status,
        business_name,
        website,
        idempotency_key
      ) values (
        v_uid,
        v_company_id,
        2,
        'in_progress',
        v_name,
        nullif(v_website, ''),
        p_idempotency_key
      )
      returning * into v_setup;
    exception
      when unique_violation then
        select * into v_setup
        from public.company_setup
        where user_id = v_uid
          and idempotency_key = p_idempotency_key
        for update;
        if not found then
          raise;
        end if;
        v_loaded := true;
    end;
    v_loaded := v_setup.id is not null;
  end if;

  if not v_loaded then
    raise exception 'Start setup at step 1';
  end if;

  if v_setup.status = 'completed' then
    raise exception 'Setup is already complete';
  end if;

  if p_step > v_setup.current_step then
    raise exception 'Finish the previous step first';
  end if;

  if p_step = 1 then
    v_name := private.json_text(p_payload->'businessName', 240);
    v_website := private.json_text(p_payload->'website', 500);
    if v_name = '' then
      raise exception 'Business name is required';
    end if;
    update public.company
    set name = v_name,
        website = nullif(v_website, '')
    where id = v_setup.company_id;
    update public.company_setup
    set business_name = v_name,
        website = nullif(v_website, ''),
        current_step = greatest(current_step, 2)
    where id = v_setup.id
    returning * into v_setup;

  elsif p_step = 2 then
    if jsonb_typeof(p_payload->'categories') is distinct from 'array' then
      raise exception 'Choose at least one category';
    end if;
    select coalesce(array_agg(left(btrim(item), 80) order by ord), '{}')
    into v_categories
    from (
      select item, ord
      from jsonb_array_elements_text(p_payload->'categories') with ordinality as t(item, ord)
      where btrim(item) <> ''
      limit 4
    ) limited;
    if coalesce(array_length(v_categories, 1), 0) < 1 then
      raise exception 'Choose at least one category';
    end if;
    update public.company_setup
    set categories = v_categories,
        current_step = greatest(current_step, 3)
    where id = v_setup.id
    returning * into v_setup;

  elsif p_step = 3 then
    v_team := private.json_text(p_payload->'teamSize', 40);
    if v_team = '' then
      raise exception 'Team size is required';
    end if;
    update public.company_setup
    set team_size = v_team,
        current_step = greatest(current_step, 4)
    where id = v_setup.id
    returning * into v_setup;

  elsif p_step = 4 then
    if jsonb_typeof(p_payload->'address') is distinct from 'object' then
      raise exception 'Street, city and country are required';
    end if;
    v_street := private.json_text(p_payload->'address'->'street', 240);
    v_city := private.json_text(p_payload->'address'->'city', 120);
    v_country := private.json_text(p_payload->'address'->'country', 120);
    v_postal := private.json_text(p_payload->'address'->'postalCode', 32);
    v_state := private.json_text(p_payload->'address'->'state', 120);
    v_timezone := private.json_text(p_payload->'address'->'timezone', 80);
    if v_timezone = '' then
      v_timezone := 'Europe/Brussels';
    end if;
    if v_street = '' or v_city = '' or v_country = '' then
      raise exception 'Street, city and country are required';
    end if;
    v_address := jsonb_build_object(
      'street', v_street,
      'city', v_city,
      'postalCode', v_postal,
      'state', v_state,
      'country', v_country,
      'timezone', v_timezone
    );
    v_location_id := v_setup.location_id;
    if v_location_id is null then
      insert into public.location (
        company_id, name, street, city, postal_code, state, country,
        timezone, is_primary, is_active, is_listed
      ) values (
        v_setup.company_id,
        coalesce(nullif(v_setup.business_name, ''), 'Salon'),
        v_street, v_city, nullif(v_postal, ''), nullif(v_state, ''), v_country,
        v_timezone, true, false, false
      )
      returning id into v_location_id;
    else
      update public.location
      set name = coalesce(nullif(v_setup.business_name, ''), name),
          street = v_street,
          city = v_city,
          postal_code = nullif(v_postal, ''),
          state = nullif(v_state, ''),
          country = v_country,
          timezone = v_timezone,
          is_active = false,
          is_listed = false
      where id = v_location_id
        and company_id = v_setup.company_id;
    end if;
    update public.company_setup
    set location_id = v_location_id,
        address = v_address,
        current_step = greatest(current_step, 5)
    where id = v_setup.id
    returning * into v_setup;

  elsif p_step = 5 then
    v_software := private.json_text(p_payload->'software', 100);
    update public.company_setup
    set current_software = nullif(v_software, ''),
        current_step = greatest(current_step, 6)
    where id = v_setup.id
    returning * into v_setup;

  else
    if v_setup.location_id is null or v_setup.current_step < 6 then
      raise exception 'Finish the previous step first';
    end if;
    if jsonb_typeof(p_payload->'openingHours') is distinct from 'object' then
      raise exception 'Opening hours are required';
    end if;
    v_hours := p_payload->'openingHours';
    if octet_length(v_hours::text) > 8000 then
      raise exception 'Setup payload is too large';
    end if;

    -- Mark the draft complete before granting membership. The in-setup
    -- guard rejects membership while this row is still in progress, and
    -- the completion trigger then marks the company established.
    update public.company_setup
    set opening_hours = v_hours,
        current_step = 6,
        status = 'completed',
        completed_at = now()
    where id = v_setup.id
    returning * into v_setup;

    update public.location
    set is_active = true
    where id = v_setup.location_id
      and company_id = v_setup.company_id;

    select s.id into v_staff_id
    from public.staff s
    where s.company_id = v_setup.company_id
      and s.user_id = v_uid
    limit 1;

    if v_staff_id is null then
      v_full := coalesce(
        nullif(btrim(v_meta->>'full_name'), ''),
        nullif(btrim(v_meta->>'name'), ''),
        split_part(coalesce(v_email, 'owner'), '@', 1)
      );
      v_first := coalesce(
        nullif(btrim(v_meta->>'given_name'), ''),
        nullif(btrim(v_meta->>'first_name'), ''),
        split_part(v_full, ' ', 1)
      );
      v_last := nullif(btrim(regexp_replace(v_full, '^\S+\s*', '')), '');
      v_last := coalesce(nullif(btrim(v_meta->>'family_name'), ''), nullif(btrim(v_meta->>'last_name'), ''), v_last);
      insert into public.staff (
        company_id, user_id, email, first_name, last_name, status
      ) values (
        v_setup.company_id,
        v_uid,
        coalesce(v_email, ''),
        left(v_first, 80),
        left(v_last, 80),
        'Active'
      )
      returning id into v_staff_id;
    end if;

    select r.id into v_owner_role
    from public.role r
    where r.name = 'owner'
      and r.scope = 'company'
      and r.is_system is true;
    if v_owner_role is null then
      raise exception 'Owner role is not configured';
    end if;

    select r.id into v_stylist_role
    from public.role r
    where r.name = 'stylist'
      and r.scope = 'location'
      and r.is_system is true;
    if v_stylist_role is null then
      raise exception 'Stylist role is not configured';
    end if;

    insert into public.company_membership (user_id, company_id, role_id)
    values (v_uid, v_setup.company_id, v_owner_role)
    on conflict (user_id, company_id) do update
      set role_id = excluded.role_id;

    insert into public.location_membership (user_id, location_id, staff_id, role_id, is_active)
    values (v_uid, v_setup.location_id, v_staff_id, v_stylist_role, true)
    on conflict (user_id, location_id) do update
      set staff_id = excluded.staff_id,
          role_id = excluded.role_id,
          is_active = true;
  end if;

  return private.salon_setup_payload(v_setup);
end;
$_$;


ALTER FUNCTION "public"."save_salon_setup"("p_step" integer, "p_payload" "jsonb", "p_setup_id" "uuid", "p_idempotency_key" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."save_salon_setup"("p_step" integer, "p_payload" "jsonb", "p_setup_id" "uuid", "p_idempotency_key" "text") IS 'Saves one setup step for a draft the caller created. Company, location, staff, and user ids in the payload are ignored. Step 6 grants access only to that company.';



CREATE OR REPLACE FUNCTION "public"."search_clients"("search_term" "text") RETURNS TABLE("id" "uuid", "first_name" "text", "last_name" "text", "email" "text", "rank" real)
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$BEGIN
 DECLARE
  query tsquery;
 BEGIN
  query := to_tsquery('simple', search_term || ':*');
  
  RETURN QUERY
  SELECT
   c.id,
   c.first_name,
   c.last_name,
   c.email,
   ts_rank_cd(c.search_vector, query)::REAL AS rank
  FROM client c
  WHERE c.search_vector @@ query
  ORDER BY rank DESC
  LIMIT 50;
 END;
EXCEPTION WHEN OTHERS THEN
 RETURN;
END;$$;


ALTER FUNCTION "public"."search_clients"("search_term" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."search_clients_by_company"("search_term" "text", "p_company_id" "uuid" DEFAULT NULL::"uuid") RETURNS TABLE("id" "uuid", "first_name" "text", "last_name" "text", "email" "text", "rank" real)
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$BEGIN
 DECLARE
  query tsquery;
 BEGIN
  query := to_tsquery('simple', search_term || ':*');

  RETURN QUERY
  SELECT
   c.id,
   c.first_name,
   c.last_name,
   c.email,
   ts_rank_cd(c.search_vector, query)::REAL AS rank
  FROM client c
  WHERE c.search_vector @@ query
    AND (
      p_company_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM client_location cl
        JOIN location loc ON loc.id = cl.location_id
        WHERE cl.client_id = c.id
          AND loc.company_id = p_company_id
      )
    )
  ORDER BY rank DESC
  LIMIT 50;
 END;
EXCEPTION WHEN OTHERS THEN
 RETURN;
END;$$;


ALTER FUNCTION "public"."search_clients_by_company"("search_term" "text", "p_company_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."search_companies"("user_lat" double precision, "user_lon" double precision, "radius_m" double precision, "searchterm" "text" DEFAULT NULL::"text") RETURNS TABLE("id" "uuid", "name" "text", "street" "text", "postal_code" "text", "city" "text", "latitude" double precision, "longitude" double precision, "distance_m" double precision)
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions', 'pg_temp'
    AS $$
BEGIN
  RETURN QUERY
  SELECT
    c.id,
    c.name,
    c.street,
    c.postal_code,
    c.city,
    ST_Y(c.geo_location::geometry)::float AS latitude,
    ST_X(c.geo_location::geometry)::float AS longitude,
    ST_Distance(
      c.geo_location::geography,
      ST_SetSRID(ST_MakePoint(user_lon, user_lat), 4326)::geography
    )::float AS distance_m
  FROM company c
  WHERE ST_DWithin(
    c.geo_location::geography,
    ST_SetSRID(ST_MakePoint(user_lon, user_lat), 4326)::geography,
    radius_m
  )
  AND (
    searchTerm IS NULL
    OR c.name ILIKE '%' || searchTerm || '%'
  )
  ORDER BY distance_m ASC;
END;
$$;


ALTER FUNCTION "public"."search_companies"("user_lat" double precision, "user_lon" double precision, "radius_m" double precision, "searchterm" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."staff_day_schedule"("p_location_id" "uuid" DEFAULT NULL::"uuid", "p_date" "date" DEFAULT NULL::"date", "p_staff_id" "uuid" DEFAULT NULL::"uuid", "p_include_canceled" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
declare
  v_location_id uuid;
  v_location_name text;
  v_tz text;
  v_date date;
  v_count integer;
  v_locations jsonb;
  v_visits jsonb;
  v_truncated boolean := false;
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'UNAUTHENTICATED');
  end if;

  if p_location_id is null then
    select count(*)::integer into v_count from public.my_location_ids();
    if v_count = 0 then
      return jsonb_build_object('error', 'NO_LOCATIONS');
    end if;
    if v_count > 1 then
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', l.id,
            'name', l.name,
            'timezone', l.timezone
          )
          order by l.name
        ),
        '[]'::jsonb
      )
      into v_locations
      from public.location l
      where l.id in (select my_location_ids from public.my_location_ids());
      return jsonb_build_object('needs_location', true, 'locations', v_locations);
    end if;
    select my_location_ids into v_location_id from public.my_location_ids() limit 1;
  else
    if not exists (
      select 1
      from public.my_location_ids() as allowed(id)
      where allowed.id = p_location_id
    ) then
      return jsonb_build_object('error', 'FORBIDDEN');
    end if;
    v_location_id := p_location_id;
  end if;

  select
    l.name,
    coalesce(nullif(l.timezone, ''), 'Europe/Brussels')
  into v_location_name, v_tz
  from public.location l
  where l.id = v_location_id;

  if v_location_name is null then
    return jsonb_build_object('error', 'FORBIDDEN');
  end if;

  v_date := coalesce(p_date, (now() at time zone v_tz)::date);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', v.id,
        'start', v.start_time,
        'end', v.end_time,
        'client_name', v.client_name,
        'client_id', v.client_id,
        'is_canceled', v.is_canceled,
        'services', v.services
      )
      order by v.ord
    ),
    '[]'::jsonb
  )
  into v_visits
  from (
    select
      a.id,
      to_char(a.start, 'HH24:MI') as start_time,
      to_char(a."end", 'HH24:MI') as end_time,
      a.start as ord,
      coalesce(
        nullif(trim(both ' ' from concat_ws(' ', c.first_name, c.last_name)), ''),
        'Walk-in'
      ) as client_name,
      c.id as client_id,
      a.is_canceled,
      (
        select coalesce(
          jsonb_agg(
            jsonb_build_object(
              'name', s.name,
              'variant', sv.name,
              'staff_name', nullif(trim(both ' ' from concat_ws(' ', st.first_name, st.last_name)), ''),
              'staff_id', seg.staff_id
            )
            order by seg.sequence
          ),
          '[]'::jsonb
        )
        from public.appointment_segment seg
        left join public.service s on s.id = seg.service_id
        left join public.service_variant sv on sv.id = seg.service_variant_id
        left join public.staff st on st.id = seg.staff_id
        where seg.appointment_id = a.id
      ) as services
    from public.appointment a
    left join public.client c on c.id = a.client_id
    where a.location_id = v_location_id
      and a.start >= v_date::timestamp
      and a.start < (v_date + 1)::timestamp
      and (p_include_canceled or a.is_canceled = false)
      and (
        p_staff_id is null
        or exists (
          select 1
          from public.appointment_segment seg
          where seg.appointment_id = a.id
            and seg.staff_id = p_staff_id
        )
      )
    order by a.start
    limit 101
  ) v;

  if jsonb_array_length(v_visits) > 100 then
    v_truncated := true;
    select coalesce(jsonb_agg(elem order by ord), '[]'::jsonb)
    into v_visits
    from jsonb_array_elements(v_visits) with ordinality as listed(elem, ord)
    where ord <= 100;
  end if;

  return jsonb_build_object(
    'location_id', v_location_id,
    'location_name', v_location_name,
    'timezone', v_tz,
    'date', to_char(v_date, 'YYYY-MM-DD'),
    'truncated', v_truncated,
    'visits', v_visits
  );
end;
$$;


ALTER FUNCTION "public"."staff_day_schedule"("p_location_id" "uuid", "p_date" "date", "p_staff_id" "uuid", "p_include_canceled" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."staff_day_schedule"("p_location_id" "uuid", "p_date" "date", "p_staff_id" "uuid", "p_include_canceled" boolean) IS 'Shop-local calendar day for the signed-in user. Times are wall-clock HH:MM in location.timezone.';



CREATE OR REPLACE FUNCTION "public"."staff_is_on_schedule"("p_company_id" "uuid", "p_staff_id" "uuid", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_location_id" "uuid" DEFAULT NULL::"uuid") RETURNS boolean
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
declare
  v_tz text;
begin
  select coalesce(
    (select loc.timezone from public.location loc where loc.id = p_location_id),
    (select loc.timezone from public.location loc where loc.company_id = p_company_id and loc.is_primary),
    'Europe/Brussels'
  ) into v_tz;

  return
    not exists (
      select 1
      from public.staff_schedule_exception e
      where e.company_id = p_company_id
        and e.staff_id = p_staff_id
        and e.kind = 'unavailable'
        and (p_location_id is null or e.location_id = p_location_id)
        and tstzrange(e.starts_at, e.ends_at) && tstzrange(p_start, p_end)
    )
    and (
      exists (
        select 1
        from public.staff_schedule_rule r
        where r.company_id = p_company_id
          and r.staff_id = p_staff_id
          and r.is_active
          and (p_location_id is null or r.location_id = p_location_id)
          and r.day_of_week = extract(dow from (p_start at time zone v_tz))::smallint
          and (r.effective_from is null or r.effective_from <= (p_start at time zone v_tz)::date)
          and (r.effective_to is null or r.effective_to >= (p_start at time zone v_tz)::date)
          and (p_start at time zone v_tz)::date = (p_end at time zone v_tz)::date
          and (p_start at time zone v_tz)::time >= r.start_time
          and (p_end at time zone v_tz)::time <= r.end_time
      )
      or exists (
        select 1
        from public.staff_schedule_exception e
        where e.company_id = p_company_id
          and e.staff_id = p_staff_id
          and e.kind = 'available_addition'
          and (p_location_id is null or e.location_id = p_location_id)
          and e.starts_at <= p_start
          and e.ends_at >= p_end
      )
    );
end;
$$;


ALTER FUNCTION "public"."staff_is_on_schedule"("p_company_id" "uuid", "p_staff_id" "uuid", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_location_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."staff_reschedule_appointment"("p_appointment_id" "uuid", "p_start" timestamp without time zone) RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_location_id uuid;
  v_start timestamp;
  v_end timestamp;
  v_canceled boolean;
  v_delta interval;
  v_allowed boolean;
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'UNAUTHENTICATED');
  end if;
  if p_appointment_id is null or p_start is null then
    return jsonb_build_object('error', 'MISSING');
  end if;

  select a.location_id, a.start, a."end", a.is_canceled
  into v_location_id, v_start, v_end, v_canceled
  from public.appointment a
  where a.id = p_appointment_id;

  if v_location_id is null then
    return jsonb_build_object('error', 'NOT_FOUND');
  end if;
  if not exists (
    select 1
    from public.my_location_ids() as allowed(id)
    where allowed.id = v_location_id
  ) then
    return jsonb_build_object('error', 'FORBIDDEN');
  end if;

  select public.has_permission('calendar:manage', v_location_id) into v_allowed;
  if v_allowed is not true then
    return jsonb_build_object('error', 'FORBIDDEN');
  end if;
  if v_canceled then
    return jsonb_build_object('error', 'CANCELED');
  end if;

  v_delta := p_start - v_start;
  if v_delta = interval '0' then
    return jsonb_build_object(
      'id', p_appointment_id,
      'location_id', v_location_id,
      'date', to_char(v_start, 'YYYY-MM-DD'),
      'start', to_char(v_start, 'HH24:MI'),
      'end', to_char(v_end, 'HH24:MI')
    );
  end if;

  update public.appointment_segment_phase
  set starts_at = starts_at + v_delta,
      ends_at = ends_at + v_delta
  where appointment_segment_id in (
    select seg.id
    from public.appointment_segment seg
    where seg.appointment_id = p_appointment_id
  );

  update public.appointment_segment
  set starts_at = starts_at + v_delta,
      ends_at = ends_at + v_delta
  where appointment_id = p_appointment_id;

  update public.appointment
  set start = start + v_delta,
      "end" = "end" + v_delta
  where id = p_appointment_id;

  select a.start, a."end"
  into v_start, v_end
  from public.appointment a
  where a.id = p_appointment_id;

  return jsonb_build_object(
    'id', p_appointment_id,
    'location_id', v_location_id,
    'date', to_char(v_start, 'YYYY-MM-DD'),
    'start', to_char(v_start, 'HH24:MI'),
    'end', to_char(v_end, 'HH24:MI')
  );
exception
  when exclusion_violation then
    return jsonb_build_object('error', 'SLOT_TAKEN');
end;
$$;


ALTER FUNCTION "public"."staff_reschedule_appointment"("p_appointment_id" "uuid", "p_start" timestamp without time zone) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."staff_reschedule_appointment"("p_appointment_id" "uuid", "p_start" timestamp without time zone) IS 'Shift one visit, every segment, and every phase by the same interval. Wall clock on the header.';



CREATE OR REPLACE FUNCTION "public"."update_location"("p_location_id" "uuid", "p_name" "text" DEFAULT NULL::"text", "p_street" "text" DEFAULT NULL::"text", "p_city" "text" DEFAULT NULL::"text", "p_postal_code" "text" DEFAULT NULL::"text", "p_state" "text" DEFAULT NULL::"text", "p_country" "text" DEFAULT NULL::"text", "p_email" "text" DEFAULT NULL::"text", "p_image_url" "text" DEFAULT NULL::"text", "p_timezone" "text" DEFAULT NULL::"text", "p_slug" "text" DEFAULT NULL::"text", "p_is_active" boolean DEFAULT NULL::boolean, "p_is_listed" boolean DEFAULT NULL::boolean, "p_lat" double precision DEFAULT NULL::double precision, "p_lon" double precision DEFAULT NULL::double precision) RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
  select private.update_location(
    p_location_id,
    p_name,
    p_street,
    p_city,
    p_postal_code,
    p_state,
    p_country,
    p_email,
    p_image_url,
    p_timezone,
    p_slug,
    p_is_active,
    p_is_listed,
    p_lat,
    p_lon
  );
$$;


ALTER FUNCTION "public"."update_location"("p_location_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."update_location"("p_location_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) IS 'Owner/admin: update location fields. Null = leave unchanged. Close with p_is_active=false (no hard-delete). is_listed only changes when p_is_listed is passed. is_primary is not writable here.';



CREATE OR REPLACE VIEW "marketplace_internal"."listed_location" WITH ("security_invoker"='false', "security_barrier"='true') AS
 SELECT "id"
   FROM "public"."location" "l"
  WHERE ("is_listed" AND "is_active");


ALTER VIEW "marketplace_internal"."listed_location" OWNER TO "postgres";


COMMENT ON VIEW "marketplace_internal"."listed_location" IS 'Ids of listed active locations. security_invoker false so marketplace RLS can see the publish flag without granting is_listed or opening location to every authenticated user. Do not add this schema to the API.';



CREATE TABLE IF NOT EXISTS "pgflow"."deps" (
    "flow_slug" "text" NOT NULL,
    "dep_slug" "text" NOT NULL,
    "step_slug" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "deps_check" CHECK (("dep_slug" <> "step_slug"))
);


ALTER TABLE "pgflow"."deps" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "pgflow"."step_states" (
    "flow_slug" "text" NOT NULL,
    "run_id" "uuid" NOT NULL,
    "step_slug" "text" NOT NULL,
    "status" "text" DEFAULT 'created'::"text" NOT NULL,
    "remaining_tasks" integer,
    "remaining_deps" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "started_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "failed_at" timestamp with time zone,
    "error_message" "text",
    "initial_tasks" integer,
    "output" "jsonb",
    "skip_reason" "text",
    "skipped_at" timestamp with time zone,
    CONSTRAINT "completed_at_is_after_started_at" CHECK ((("completed_at" IS NULL) OR ("completed_at" >= "started_at"))),
    CONSTRAINT "completed_at_or_failed_at_or_skipped_at" CHECK ((((
CASE
    WHEN ("completed_at" IS NOT NULL) THEN 1
    ELSE 0
END +
CASE
    WHEN ("failed_at" IS NOT NULL) THEN 1
    ELSE 0
END) +
CASE
    WHEN ("skipped_at" IS NOT NULL) THEN 1
    ELSE 0
END) <= 1)),
    CONSTRAINT "failed_at_is_after_started_at" CHECK ((("failed_at" IS NULL) OR ("failed_at" >= "started_at"))),
    CONSTRAINT "initial_tasks_known_when_started" CHECK ((("status" <> 'started'::"text") OR ("initial_tasks" IS NOT NULL))),
    CONSTRAINT "output_only_for_completed_or_null" CHECK ((("output" IS NULL) OR ("status" = 'completed'::"text"))),
    CONSTRAINT "remaining_tasks_state_consistency" CHECK ((("remaining_tasks" IS NULL) OR ("status" <> ALL (ARRAY['created'::"text", 'skipped'::"text"])))),
    CONSTRAINT "skip_reason_matches_status" CHECK (((("status" = 'skipped'::"text") AND ("skip_reason" IS NOT NULL)) OR (("status" <> 'skipped'::"text") AND ("skip_reason" IS NULL)))),
    CONSTRAINT "skipped_at_is_after_created_at" CHECK ((("skipped_at" IS NULL) OR ("skipped_at" >= "created_at"))),
    CONSTRAINT "started_at_is_after_created_at" CHECK ((("started_at" IS NULL) OR ("started_at" >= "created_at"))),
    CONSTRAINT "status_and_remaining_tasks_match" CHECK ((("status" <> 'completed'::"text") OR ("remaining_tasks" = 0))),
    CONSTRAINT "status_is_valid" CHECK (("status" = ANY (ARRAY['created'::"text", 'started'::"text", 'completed'::"text", 'failed'::"text", 'skipped'::"text"]))),
    CONSTRAINT "step_states_initial_tasks_check" CHECK ((("initial_tasks" IS NULL) OR ("initial_tasks" >= 0))),
    CONSTRAINT "step_states_remaining_deps_check" CHECK (("remaining_deps" >= 0))
);


ALTER TABLE "pgflow"."step_states" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "pgflow"."worker_functions" (
    "function_name" "text" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "debounce" interval DEFAULT '00:00:06'::interval NOT NULL,
    "last_invoked_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "start_mode" "text" DEFAULT 'http'::"text" NOT NULL,
    CONSTRAINT "worker_functions_debounce_check" CHECK (("debounce" >= '00:00:01'::interval)),
    CONSTRAINT "worker_functions_start_mode_check" CHECK (("start_mode" = ANY (ARRAY['http'::"text", 'process'::"text"])))
);


ALTER TABLE "pgflow"."worker_functions" OWNER TO "postgres";


COMMENT ON TABLE "pgflow"."worker_functions" IS 'Registry of edge functions that run pgflow workers, used by ensure_workers() cron';



COMMENT ON COLUMN "pgflow"."worker_functions"."function_name" IS 'Name of the Supabase Edge Function';



COMMENT ON COLUMN "pgflow"."worker_functions"."enabled" IS 'Whether ensure_workers() should ping this function';



COMMENT ON COLUMN "pgflow"."worker_functions"."debounce" IS 'Minimum interval between invocation attempts for this function';



COMMENT ON COLUMN "pgflow"."worker_functions"."last_invoked_at" IS 'When ensure_workers() last pinged this function (used for debouncing)';



COMMENT ON COLUMN "pgflow"."worker_functions"."start_mode" IS 'How this worker function is started: http workers are pinged by ensure_workers(), process workers self-start';



CREATE TABLE IF NOT EXISTS "pgflow"."workers" (
    "worker_id" "uuid" NOT NULL,
    "queue_name" "text" NOT NULL,
    "function_name" "text" NOT NULL,
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deprecated_at" timestamp with time zone,
    "last_heartbeat_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "stopped_at" timestamp with time zone,
    "pgflow_version" "text"
);


ALTER TABLE "pgflow"."workers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "pgflow_telemetry"."job_registry" (
    "jobname" "text" NOT NULL,
    "jobid" bigint NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "pgflow_telemetry"."job_registry" OWNER TO "postgres";


COMMENT ON TABLE "pgflow_telemetry"."job_registry" IS 'Record of telemetry cron jobs pgflow scheduled; reconciled by disable() while job_is_scheduled() proves existence';



CREATE TABLE IF NOT EXISTS "pgflow_telemetry"."sent_reports" (
    "day" "date" NOT NULL,
    "payload" "jsonb" NOT NULL,
    "request_id" bigint,
    "sent_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "pgflow_telemetry"."sent_reports" OWNER TO "postgres";


COMMENT ON TABLE "pgflow_telemetry"."sent_reports" IS 'Audit log of every telemetry payload sent; unique day is the dedup marker';



CREATE TABLE IF NOT EXISTS "public"."appointment" (
    "staff_id" "uuid" NOT NULL,
    "client_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "price" numeric NOT NULL,
    "start" timestamp without time zone NOT NULL,
    "end" timestamp without time zone NOT NULL,
    "notes" "text",
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "is_canceled" boolean DEFAULT false NOT NULL,
    "cancel_reason" "text",
    "canceled_by" "text",
    "client_email" "text",
    "reminder_sent" boolean DEFAULT false,
    "image_path" "text",
    "status" "text" DEFAULT 'scheduled'::"text",
    "allow_overlap" boolean DEFAULT false,
    "staff_notes" "text",
    "staff_image_path" "text",
    "free_duration" numeric DEFAULT '0'::numeric,
    "free_duration_offset" numeric DEFAULT '0'::numeric,
    "external_reference_id" "text",
    "send_confirmation" boolean DEFAULT true,
    "location_id" "uuid" NOT NULL,
    "deposit_amount" numeric,
    "deposit_paid_at" timestamp with time zone,
    "hold_expires_at" timestamp with time zone,
    CONSTRAINT "appointment_deposit_amount_check" CHECK ((("deposit_amount" IS NULL) OR ("deposit_amount" >= (0)::numeric))),
    CONSTRAINT "appointment_status_check" CHECK (("status" = ANY (ARRAY['pending_deposit'::"text", 'scheduled'::"text", 'completed'::"text", 'canceled'::"text", 'no_show'::"text"])))
);


ALTER TABLE "public"."appointment" OWNER TO "postgres";


COMMENT ON COLUMN "public"."appointment"."hold_expires_at" IS 'UTC expiry for pending_deposit checkout hold; null when not holding / after pay or release.';



CREATE TABLE IF NOT EXISTS "public"."appointment_access_token" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "appointment_id" "uuid" NOT NULL,
    "token_hash" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL
);


ALTER TABLE "public"."appointment_access_token" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."appointment_segment" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "appointment_id" "uuid" NOT NULL,
    "service_id" "uuid" NOT NULL,
    "service_variant_id" "uuid" NOT NULL,
    "staff_id" "uuid" NOT NULL,
    "sequence" integer NOT NULL,
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    "price" numeric,
    "price_net" numeric,
    "allow_overlap" boolean DEFAULT false NOT NULL,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "location_id" "uuid" NOT NULL,
    CONSTRAINT "appointment_segment_range_chk" CHECK (("ends_at" > "starts_at")),
    CONSTRAINT "appointment_segment_seq_chk" CHECK (("sequence" >= 0))
);

ALTER TABLE ONLY "public"."appointment_segment" FORCE ROW LEVEL SECURITY;


ALTER TABLE "public"."appointment_segment" OWNER TO "postgres";


COMMENT ON TABLE "public"."appointment_segment" IS 'Timed/staffed service line. Replaces appointment_treatment.';



CREATE TABLE IF NOT EXISTS "public"."appointment_segment_phase" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "appointment_segment_id" "uuid" NOT NULL,
    "staff_id" "uuid" NOT NULL,
    "sequence" integer NOT NULL,
    "phase_type" "text" NOT NULL,
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    "allow_overlap" boolean DEFAULT false NOT NULL,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "location_id" "uuid" NOT NULL,
    CONSTRAINT "appointment_segment_phase_range_chk" CHECK (("ends_at" > "starts_at")),
    CONSTRAINT "appointment_segment_phase_seq_chk" CHECK (("sequence" >= 0)),
    CONSTRAINT "appointment_segment_phase_type_chk" CHECK (("phase_type" = ANY (ARRAY['busy'::"text", 'free'::"text", 'buffer'::"text"])))
);

ALTER TABLE ONLY "public"."appointment_segment_phase" FORCE ROW LEVEL SECURITY;


ALTER TABLE "public"."appointment_segment_phase" OWNER TO "postgres";


COMMENT ON TABLE "public"."appointment_segment_phase" IS 'Timed phases. busy+buffer lock staff. free is offerable. buffer is hidden from client duration.';



CREATE TABLE IF NOT EXISTS "public"."booking_hold" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "location_id" "uuid",
    "staff_id" "uuid" NOT NULL,
    "service_id" "uuid" NOT NULL,
    "client_id" "uuid",
    "client_email" "text",
    "client_first_name" "text",
    "client_last_name" "text",
    "client_phone" "text",
    "notes" "text",
    "segments" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "deposit_amount" numeric NOT NULL,
    "price" numeric NOT NULL,
    "stripe_checkout_session_id" "text",
    "stripe_payment_intent_id" "text",
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "booking_hold_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'completed'::"text", 'expired'::"text", 'canceled'::"text"])))
);


ALTER TABLE "public"."booking_hold" OWNER TO "postgres";


COMMENT ON TABLE "public"."booking_hold" IS 'Temporary calendar-slot hold during Stripe deposit Checkout. Not an appointment; webhook promotes to appointment on payment success.';



COMMENT ON COLUMN "public"."booking_hold"."service_id" IS 'Primary service; full multi-service payload also stored in segments jsonb.';



COMMENT ON COLUMN "public"."booking_hold"."segments" IS 'Same shape as create_appointment segments (service_id, service_variant_id, staff_id, ...).';



COMMENT ON COLUMN "public"."booking_hold"."starts_at" IS 'Full visit window start (buffers/phases included), matching a real appointment.';



COMMENT ON COLUMN "public"."booking_hold"."ends_at" IS 'Full visit window end (buffers/phases included), matching a real appointment.';



CREATE TABLE IF NOT EXISTS "public"."client" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "first_name" "text",
    "last_name" "text",
    "email" "text",
    "phone" "text",
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "user_id" "uuid",
    "search_vector" "tsvector" GENERATED ALWAYS AS (("setweight"("to_tsvector"('"simple"'::"regconfig", COALESCE("first_name", ''::"text")), 'A'::"char") || "setweight"("to_tsvector"('"simple"'::"regconfig", COALESCE("last_name", ''::"text")), 'A'::"char"))) STORED
);


ALTER TABLE "public"."client" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."client_location" (
    "client_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."client_location" OWNER TO "postgres";


COMMENT ON TABLE "public"."client_location" IS 'Day-to-day logbook scope. 1 client + N locations. Keep client_company as company rollup.';



CREATE TABLE IF NOT EXISTS "public"."client_notes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "note" "text",
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone
);


ALTER TABLE "public"."client_notes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."company" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "country" "text",
    "state" "text",
    "city" "text",
    "postal_code" "text",
    "street" "text",
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "image_url" "text",
    "email" "text",
    "geo_location" "public"."geography",
    "description" "text",
    "slug" "text",
    "deposit_enabled" boolean DEFAULT false NOT NULL,
    "deposit_type" "text",
    "deposit_fixed_amount" numeric,
    "deposit_percent" numeric,
    "website" "text",
    "setup_status" "text" DEFAULT 'established'::"text" NOT NULL,
    CONSTRAINT "company_deposit_fixed_amount_check" CHECK ((("deposit_fixed_amount" IS NULL) OR ("deposit_fixed_amount" >= (0)::numeric))),
    CONSTRAINT "company_deposit_percent_check" CHECK ((("deposit_percent" IS NULL) OR (("deposit_percent" >= (0)::numeric) AND ("deposit_percent" <= (100)::numeric)))),
    CONSTRAINT "company_deposit_type_check" CHECK ((("deposit_type" IS NULL) OR ("deposit_type" = ANY (ARRAY['fixed'::"text", 'percent'::"text"])))),
    CONSTRAINT "company_setup_status_value_check" CHECK (("setup_status" = ANY (ARRAY['established'::"text", 'in_setup'::"text"])))
);


ALTER TABLE "public"."company" OWNER TO "postgres";


COMMENT ON COLUMN "public"."company"."setup_status" IS 'established companies are usable. in_setup companies stay out of the app until their own setup completes.';



CREATE TABLE IF NOT EXISTS "public"."company_integrations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "company_id" "uuid",
    "integration_type" "text",
    "api_key" "text",
    "api_password" "text",
    "external_company_id" "text",
    "config" "jsonb",
    "active" boolean
);


ALTER TABLE "public"."company_integrations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."company_membership" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "role_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."company_membership" OWNER TO "postgres";


COMMENT ON TABLE "public"."company_membership" IS 'Company-scoped assignment (owner/admin). No per-location row. JWT is a cache.';



CREATE TABLE IF NOT EXISTS "public"."company_payment_account" (
    "company_id" "uuid" NOT NULL,
    "provider" "text" DEFAULT 'stripe'::"text" NOT NULL,
    "provider_account_id" "text" NOT NULL,
    "charges_enabled" boolean DEFAULT false NOT NULL,
    "payouts_enabled" boolean DEFAULT false NOT NULL,
    "details_submitted" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "company_payment_account_provider_check" CHECK (("provider" = ANY (ARRAY['stripe'::"text", 'mollie'::"text"])))
);


ALTER TABLE "public"."company_payment_account" OWNER TO "postgres";


COMMENT ON TABLE "public"."company_payment_account" IS 'Connected payment account, company-level. provider is stripe today (mollie later). charges_enabled is the single gate for card PaymentIntents.';



COMMENT ON COLUMN "public"."company_payment_account"."company_id" IS 'One connected account per company. Payouts stay company-level after multi-location.';



COMMENT ON COLUMN "public"."company_payment_account"."provider" IS 'Payment provider key: stripe now, mollie later.';



COMMENT ON COLUMN "public"."company_payment_account"."provider_account_id" IS 'Provider-native account id (Stripe acct_..., later Mollie).';



COMMENT ON COLUMN "public"."company_payment_account"."charges_enabled" IS 'Mirrored from the provider account. Card payments require true.';



COMMENT ON COLUMN "public"."company_payment_account"."payouts_enabled" IS 'Mirrored from the provider account.';



COMMENT ON COLUMN "public"."company_payment_account"."details_submitted" IS 'Mirrored from the provider account. Not sufficient to take cards.';



CREATE TABLE IF NOT EXISTS "public"."deposit_policy" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "service_id" "uuid",
    "rule_type" "text" NOT NULL,
    "amount_type" "text" NOT NULL,
    "amount" numeric NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    CONSTRAINT "deposit_policy_amount_chk" CHECK ((("amount" > (0)::numeric) AND (("amount_type" <> 'percentage'::"text") OR ("amount" <= (100)::numeric)))),
    CONSTRAINT "deposit_policy_amount_type_chk" CHECK (("amount_type" = ANY (ARRAY['fixed'::"text", 'percentage'::"text"]))),
    CONSTRAINT "deposit_policy_rule_type_chk" CHECK (("rule_type" = ANY (ARRAY['always'::"text", 'first_time_client'::"text"])))
);


ALTER TABLE "public"."deposit_policy" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."invitation" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "status" "text" NOT NULL,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "location_id" "uuid",
    "role_id" "uuid" NOT NULL,
    "invited_by" "uuid",
    "token_hash" "text",
    "expires_at" timestamp with time zone,
    "accepted_at" timestamp with time zone,
    "email_sent_at" timestamp with time zone,
    "first_name" "text",
    "last_name" "text",
    "staff_id" "uuid",
    CONSTRAINT "invitation_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'accepting'::"text", 'accepted'::"text", 'revoked'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."invitation" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."location_marketplace_category" (
    "location_id" "uuid" NOT NULL,
    "marketplace_category_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."location_marketplace_category" OWNER TO "postgres";


COMMENT ON TABLE "public"."location_marketplace_category" IS 'Which marketplace categories a salon location presents itself as. Home-screen filters read these. A specific treatment is found by search on service names, not by tagging each service.';



CREATE TABLE IF NOT EXISTS "public"."location_membership" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "location_id" "uuid" NOT NULL,
    "staff_id" "uuid",
    "role_id" "uuid" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."location_membership" OWNER TO "postgres";


COMMENT ON TABLE "public"."location_membership" IS 'Location-scoped assignment (manager/stylist/staff/freelancer). 1 staff row = 1 person.';



CREATE TABLE IF NOT EXISTS "public"."location_service" (
    "location_id" "uuid" NOT NULL,
    "service_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."location_service" OWNER TO "postgres";


COMMENT ON TABLE "public"."location_service" IS 'Which location sells a company-scoped service. Price override / menu UI later.';



CREATE TABLE IF NOT EXISTS "public"."marketplace_category" (
    "id" "uuid" NOT NULL,
    "parent_id" "uuid",
    "name" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "sort_order" integer NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."marketplace_category" OWNER TO "postgres";


COMMENT ON TABLE "public"."marketplace_category" IS 'Fixed consumer categories. Clients may read active rows. Writes are service_role / migrations only — there is no insert policy.';



COMMENT ON COLUMN "public"."marketplace_category"."parent_id" IS 'Optional parent. The seed is flat (all null). No touch trigger on updated_at.';



COMMENT ON COLUMN "public"."marketplace_category"."slug" IS 'Stable kebab-case key. Prefer this over id in clients.';



CREATE TABLE IF NOT EXISTS "public"."marketplace_category_translation" (
    "marketplace_category_id" "uuid" NOT NULL,
    "locale" "text" NOT NULL,
    "name" "text" NOT NULL,
    CONSTRAINT "marketplace_category_translation_locale_check" CHECK (("locale" = ANY (ARRAY['nl'::"text", 'fr'::"text", 'de'::"text", 'en'::"text", 'pt'::"text"]))),
    CONSTRAINT "marketplace_category_translation_name_check" CHECK (("btrim"("name") <> ''::"text"))
);


ALTER TABLE "public"."marketplace_category_translation" OWNER TO "postgres";


COMMENT ON TABLE "public"."marketplace_category_translation" IS 'Display names for marketplace categories. Dutch on marketplace_category.name stays the fallback. Clients may read rows whose category is active.';



CREATE TABLE IF NOT EXISTS "public"."marketplace_location_like" (
    "location_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."marketplace_location_like" OWNER TO "postgres";


COMMENT ON TABLE "public"."marketplace_location_like" IS 'Consumer likes. A user can select, insert, and delete only their own rows. Insert requires the location to be listed and active. Delete is allowed after unlist so the user can remove a stale like.';



CREATE TABLE IF NOT EXISTS "public"."marketplace_media" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "location_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "storage_path" "text" NOT NULL,
    "type" "text" DEFAULT 'IMAGE'::"text" NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "marketplace_media_storage_path_nonempty" CHECK (("storage_path" <> ''::"text")),
    CONSTRAINT "marketplace_media_storage_path_prefix" CHECK ("starts_with"("storage_path", (("company_id")::"text" || '/'::"text"))),
    CONSTRAINT "marketplace_media_type_nonempty" CHECK (("type" <> ''::"text"))
);


ALTER TABLE "public"."marketplace_media" OWNER TO "postgres";


COMMENT ON TABLE "public"."marketplace_media" IS 'Gallery rows for a location. storage_path is an object name in the marketplace bucket and must start with {company_id}/. company_id is denormalized so the storage policies can check the prefix without a join. Public read is listed active locations only. locations:manage or settings:manage on the company may read and write even before the location is listed. type defaults to IMAGE.';



COMMENT ON COLUMN "public"."marketplace_media"."storage_path" IS 'Object name inside bucket marketplace. Lowercase company uuid prefix, matching storage.objects policies. Example: {company_id}/locations/{location_id}/{file}.jpg';



CREATE TABLE IF NOT EXISTS "public"."marketplace_search_location" (
    "location_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "image_url" "text",
    "city" "text",
    "address" "text",
    "coordinates" "public"."geography"(Point,4326) NOT NULL,
    "category_ids" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "search_text" "text" DEFAULT ''::"text" NOT NULL,
    "search_vector" "tsvector" GENERATED ALWAYS AS ("to_tsvector"('"simple"'::"regconfig", "search_text")) STORED,
    "treatments" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "rating" numeric(3,2),
    "review_count" integer DEFAULT 0 NOT NULL,
    "like_count" integer DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "marketplace_search_location_like_count_nonnegative" CHECK (("like_count" >= 0)),
    CONSTRAINT "marketplace_search_location_rating_range" CHECK ((("rating" IS NULL) OR (("rating" >= (0)::numeric) AND ("rating" <= (5)::numeric)))),
    CONSTRAINT "marketplace_search_location_review_count_nonnegative" CHECK (("review_count" >= 0)),
    CONSTRAINT "marketplace_search_location_treatments_array" CHECK (("jsonb_typeof"("treatments") = 'array'::"text"))
);


ALTER TABLE "public"."marketplace_search_location" OWNER TO "postgres";


COMMENT ON TABLE "public"."marketplace_search_location" IS 'Derived marketplace search document. No is_published column: if the row exists, the location is in the public index. Written only by the sync edge function (service_role / direct DB). Clients get SELECT.';



COMMENT ON COLUMN "public"."marketplace_search_location"."address" IS 'Street and postal code, composed by sync from location.street and location.postal_code. City stays its own column. The public profile reads the live location columns, not this copy.';



COMMENT ON COLUMN "public"."marketplace_search_location"."coordinates" IS 'Copy of location.geo_location. NOT NULL because locations without a point are not indexed.';



COMMENT ON COLUMN "public"."marketplace_search_location"."category_ids" IS 'Distinct marketplace_category ids of visible services offered here. Filtered with the overlaps operator (&&), never by unnesting treatments.';



COMMENT ON COLUMN "public"."marketplace_search_location"."search_text" IS 'Denormalized name, city, category names, and visible service names. Built in TypeScript by the sync. Trigram fallback for suggest/search.';



COMMENT ON COLUMN "public"."marketplace_search_location"."search_vector" IS 'Generated from search_text with the built-in simple text search config. No custom dictionary and no new function. simple matches salon names better than dutch stemming.';



COMMENT ON COLUMN "public"."marketplace_search_location"."treatments" IS 'Display list only. Shape: [{"serviceId","serviceVariantId","name"}]. serviceVariantId is the first active variant. Do not index or filter on it.';



COMMENT ON COLUMN "public"."marketplace_search_location"."rating" IS 'Reserved. Stays null until reviews exist. Ranking treats null as 0.';



COMMENT ON COLUMN "public"."marketplace_search_location"."review_count" IS 'Reserved. Stays 0 until reviews exist.';



COMMENT ON COLUMN "public"."marketplace_search_location"."like_count" IS 'Recounted from marketplace_location_like by sync (when a row is rebuilt) and by the daily like-count edge function. Not a +1/-1 counter.';



COMMENT ON COLUMN "public"."marketplace_search_location"."updated_at" IS 'Set by the sync upsert. There is no touch trigger.';



CREATE TABLE IF NOT EXISTS "public"."order" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid",
    "status" "text" DEFAULT 'pending'::"text",
    "completed_at" timestamp without time zone,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "order_number" "text",
    "subtotal" numeric,
    "tax_amount" numeric,
    "discount_amount" numeric,
    "total_amount" numeric,
    "amount_paid" numeric,
    "payment_status" "text" DEFAULT 'unpaid'::"text",
    "notes" "text",
    "company_id" "uuid",
    "date" timestamp with time zone,
    "location_id" "uuid" NOT NULL,
    CONSTRAINT "order_amount_paid_nonneg" CHECK ((("amount_paid" IS NULL) OR ("amount_paid" >= (0)::numeric))),
    CONSTRAINT "order_discount_amount_nonneg" CHECK ((("discount_amount" IS NULL) OR ("discount_amount" >= (0)::numeric))),
    CONSTRAINT "order_total_amount_nonneg" CHECK ((("total_amount" IS NULL) OR ("total_amount" >= (0)::numeric)))
);


ALTER TABLE "public"."order" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."order_item" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "order_id" "uuid" NOT NULL,
    "appointment_id" "uuid",
    "product_id" "uuid",
    "quantity" numeric DEFAULT '1'::numeric,
    "unit_price" numeric,
    "vat_rate" numeric DEFAULT '21'::numeric,
    "total" numeric,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "company_id" "uuid" NOT NULL,
    "discount_amount" numeric,
    "appointment_segment_id" "uuid",
    "service_id" "uuid",
    "service_variant_id" "uuid",
    "location_id" "uuid" NOT NULL,
    CONSTRAINT "order_item_discount_amount_nonneg" CHECK ((("discount_amount" IS NULL) OR ("discount_amount" >= (0)::numeric))),
    CONSTRAINT "order_item_quantity_positive" CHECK (("quantity" > (0)::numeric)),
    CONSTRAINT "order_item_total_nonneg" CHECK ((("total" IS NULL) OR ("total" >= (0)::numeric))),
    CONSTRAINT "order_item_unit_price_nonneg" CHECK ((("unit_price" IS NULL) OR ("unit_price" >= (0)::numeric)))
);


ALTER TABLE "public"."order_item" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payment" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "payment_method" "text",
    "amount_gross" numeric,
    "status" "text",
    "processor_ref" "text",
    "paid_at" timestamp with time zone,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "company_id" "uuid",
    "order_id" "uuid",
    "payment_status" "text",
    "amount" numeric,
    "last_four_digits" "text",
    "card_type" "text",
    "total_cash_received" numeric,
    "notes" "text",
    "payment_provider" "text",
    "provider_payment_intent_id" "text",
    "provider_charge_id" "text",
    "provider_refund_id" "text",
    "card_brand" "text",
    "cashbook_id" "text",
    "location_id" "uuid" NOT NULL,
    "appointment_id" "uuid",
    "booking_hold_id" "uuid",
    CONSTRAINT "payment_amount_gross_nonneg" CHECK ((("amount_gross" IS NULL) OR ("amount_gross" >= (0)::numeric))),
    CONSTRAINT "payment_amount_nonneg" CHECK ((("amount" IS NULL) OR ("amount" >= (0)::numeric))),
    CONSTRAINT "payment_status_vocab" CHECK (("status" = ANY (ARRAY['pending'::"text", 'succeeded'::"text", 'failed'::"text", 'refunded'::"text"])))
);


ALTER TABLE "public"."payment" OWNER TO "postgres";


COMMENT ON COLUMN "public"."payment"."provider_payment_intent_id" IS 'Provider payment intent id (Stripe pi_... today). Renamed from stripe_payment_intent_id.';



COMMENT ON COLUMN "public"."payment"."provider_charge_id" IS 'Provider charge id (Stripe ch_... today). Renamed from stripe_charge_id.';



COMMENT ON COLUMN "public"."payment"."provider_refund_id" IS 'Provider refund id (Stripe re_... today). Renamed from stripe_refund_it.';



COMMENT ON COLUMN "public"."payment"."booking_hold_id" IS 'Deposit Checkout payment linked to booking_hold before appointment exists; null for non-hold payments.';



CREATE TABLE IF NOT EXISTS "public"."permission" (
    "key" "text" NOT NULL
);


ALTER TABLE "public"."permission" OWNER TO "postgres";


COMMENT ON TABLE "public"."permission" IS 'Global permission catalog. Companies do not create keys. manage = full bundle on that resource.';



CREATE TABLE IF NOT EXISTS "public"."product" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text",
    "sku" "text",
    "barcode" "text",
    "price_gross" numeric,
    "stock_qty" numeric,
    "vat_rate" numeric,
    "active" boolean DEFAULT true,
    "created_at" timestamp without time zone NOT NULL,
    "updated_at" timestamp without time zone,
    "cost_price" numeric,
    "description" "text",
    "company_id" "uuid" NOT NULL,
    "price_net" numeric,
    "product_category_id" "uuid",
    "product_line_id" "uuid",
    CONSTRAINT "product_price_gross_nonneg" CHECK ((("price_gross" IS NULL) OR ("price_gross" >= (0)::numeric))),
    CONSTRAINT "product_stock_qty_nonneg" CHECK ((("stock_qty" IS NULL) OR ("stock_qty" >= (0)::numeric)))
);


ALTER TABLE "public"."product" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."product_category" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "name" "text",
    "sort_order" smallint,
    "is_active" boolean,
    "company_id" "uuid"
);


ALTER TABLE "public"."product_category" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."product_line" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "name" "text",
    "company_id" "uuid",
    "is_active" boolean
);


ALTER TABLE "public"."product_line" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."rate_limit_counter" (
    "key" "text" NOT NULL,
    "window_start" timestamp with time zone DEFAULT "now"() NOT NULL,
    "count" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."rate_limit_counter" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."referral_code" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "code" "text" NOT NULL,
    "referrer_client_id" "uuid",
    "is_active" boolean DEFAULT true,
    "expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone
);


ALTER TABLE "public"."referral_code" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."referral_redemption" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "referral_code_id" "uuid" NOT NULL,
    "referred_client_id" "uuid" NOT NULL,
    "appointment_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "referrer_client_id" "uuid"
);


ALTER TABLE "public"."referral_redemption" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."role" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "scope" "text" NOT NULL,
    "name" "text" NOT NULL,
    "is_system" boolean DEFAULT false NOT NULL,
    "company_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "role_scope_check" CHECK (("scope" = ANY (ARRAY['company'::"text", 'location'::"text"]))),
    CONSTRAINT "role_system_company_check" CHECK ((("is_system" AND ("company_id" IS NULL)) OR ((NOT "is_system") AND ("company_id" IS NOT NULL))))
);


ALTER TABLE "public"."role" OWNER TO "postgres";


COMMENT ON TABLE "public"."role" IS 'Role is a permission bundle. scope=company|location. is_system + company_id null = catalog role. Never mutate system rows. Custom roles (company_id set) are later.';



COMMENT ON COLUMN "public"."role"."scope" IS 'Enforced at membership tables: company roles only on company_membership, location roles only on location_membership.';



CREATE TABLE IF NOT EXISTS "public"."role_permission" (
    "role_id" "uuid" NOT NULL,
    "permission_key" "text" NOT NULL
);


ALTER TABLE "public"."role_permission" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."service" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "color" "text" DEFAULT '#34D399'::"text",
    "image_path" "text",
    "booking_interval_minutes" numeric DEFAULT 60,
    "display_order" numeric,
    "is_active" boolean DEFAULT true,
    "is_deleted" boolean DEFAULT false,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "is_marketplace_visible" boolean DEFAULT true NOT NULL
);

ALTER TABLE ONLY "public"."service" FORCE ROW LEVEL SECURITY;


ALTER TABLE "public"."service" OWNER TO "postgres";


COMMENT ON TABLE "public"."service" IS 'New name for treatment. Empty until segments backfill.';



COMMENT ON COLUMN "public"."service"."is_marketplace_visible" IS 'When false, marketplace sync omits the service from search treatments, suggest, and the public profile. Default true so existing services stay eligible until a salon hides them. There is no treatment table.';



CREATE TABLE IF NOT EXISTS "public"."service_translation" (
    "service_id" "uuid" NOT NULL,
    "locale" "text" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    CONSTRAINT "service_translation_description_check" CHECK ((("description" IS NULL) OR ("btrim"("description") <> ''::"text"))),
    CONSTRAINT "service_translation_locale_check" CHECK (("locale" = ANY (ARRAY['nl'::"text", 'fr'::"text", 'de'::"text", 'en'::"text", 'pt'::"text"]))),
    CONSTRAINT "service_translation_name_check" CHECK (("btrim"("name") <> ''::"text"))
);


ALTER TABLE "public"."service_translation" OWNER TO "postgres";


COMMENT ON TABLE "public"."service_translation" IS 'Optional display names for a service. Blank names are not stored. The original service.name stays the salon''s own text.';



CREATE TABLE IF NOT EXISTS "public"."service_variant" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "service_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "price" numeric NOT NULL,
    "price_net" numeric,
    "max_price" numeric,
    "vat_rate" numeric,
    "client_duration_minutes" numeric NOT NULL,
    "staff_duration_minutes" numeric,
    "image_path" "text",
    "display_order" numeric,
    "is_active" boolean DEFAULT true,
    "is_deleted" boolean DEFAULT false,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone
);

ALTER TABLE ONLY "public"."service_variant" FORCE ROW LEVEL SECURITY;


ALTER TABLE "public"."service_variant" OWNER TO "postgres";


COMMENT ON TABLE "public"."service_variant" IS 'New name for price_option. Empty until segments backfill.';



CREATE TABLE IF NOT EXISTS "public"."service_variant_phase" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "service_variant_id" "uuid" NOT NULL,
    "sequence" integer NOT NULL,
    "phase_type" "text" NOT NULL,
    "duration_minutes" numeric NOT NULL,
    "label" "text",
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    CONSTRAINT "service_variant_phase_duration_chk" CHECK (("duration_minutes" > (0)::numeric)),
    CONSTRAINT "service_variant_phase_seq_chk" CHECK (("sequence" >= 0)),
    CONSTRAINT "service_variant_phase_type_chk" CHECK (("phase_type" = ANY (ARRAY['busy'::"text", 'free'::"text", 'buffer'::"text"])))
);

ALTER TABLE ONLY "public"."service_variant_phase" FORCE ROW LEVEL SECURITY;


ALTER TABLE "public"."service_variant_phase" OWNER TO "postgres";


COMMENT ON TABLE "public"."service_variant_phase" IS 'Template phases per variant: busy (client+staff), free (client / inwerktijd), buffer (staff only).';



CREATE TABLE IF NOT EXISTS "public"."service_variant_translation" (
    "service_variant_id" "uuid" NOT NULL,
    "locale" "text" NOT NULL,
    "name" "text" NOT NULL,
    CONSTRAINT "service_variant_translation_locale_check" CHECK (("locale" = ANY (ARRAY['nl'::"text", 'fr'::"text", 'de'::"text", 'en'::"text", 'pt'::"text"]))),
    CONSTRAINT "service_variant_translation_name_check" CHECK (("btrim"("name") <> ''::"text"))
);


ALTER TABLE "public"."service_variant_translation" OWNER TO "postgres";


COMMENT ON TABLE "public"."service_variant_translation" IS 'Optional display name for a service option. Blank names are not stored.';



CREATE TABLE IF NOT EXISTS "public"."staff" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "first_name" "text",
    "last_name" "text",
    "email" "text" NOT NULL,
    "phone" "text",
    "specialization" "text",
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "company_id" "uuid",
    "image_path" "text",
    "status" "text" DEFAULT 'Active'::"text",
    "hire_date" "date" DEFAULT CURRENT_DATE,
    "specialties" "text"[] DEFAULT '{}'::"text"[],
    "slug" "text",
    CONSTRAINT "check_staff_status" CHECK (("status" = ANY (ARRAY['Active'::"text", 'Inactive'::"text", 'On Leave'::"text"])))
);


ALTER TABLE "public"."staff" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."staff_schedule_exception" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "staff_id" "uuid" NOT NULL,
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    "kind" "text" NOT NULL,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "location_id" "uuid" NOT NULL,
    CONSTRAINT "staff_schedule_exception_kind_chk" CHECK (("kind" = ANY (ARRAY['available_addition'::"text", 'unavailable'::"text"]))),
    CONSTRAINT "staff_schedule_exception_range_chk" CHECK (("ends_at" > "starts_at"))
);

ALTER TABLE ONLY "public"."staff_schedule_exception" FORCE ROW LEVEL SECURITY;


ALTER TABLE "public"."staff_schedule_exception" OWNER TO "postgres";


COMMENT ON TABLE "public"."staff_schedule_exception" IS 'One-off extra hours or time off.';



CREATE TABLE IF NOT EXISTS "public"."staff_schedule_rule" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "staff_id" "uuid" NOT NULL,
    "day_of_week" smallint NOT NULL,
    "start_time" time without time zone NOT NULL,
    "end_time" time without time zone NOT NULL,
    "effective_from" "date",
    "effective_to" "date",
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "location_id" "uuid" NOT NULL,
    CONSTRAINT "staff_schedule_rule_dow_chk" CHECK ((("day_of_week" >= 0) AND ("day_of_week" <= 6))),
    CONSTRAINT "staff_schedule_rule_range_chk" CHECK (("end_time" > "start_time"))
);

ALTER TABLE ONLY "public"."staff_schedule_rule" FORCE ROW LEVEL SECURITY;


ALTER TABLE "public"."staff_schedule_rule" OWNER TO "postgres";


COMMENT ON TABLE "public"."staff_schedule_rule" IS 'Recurring weekly hours. Replaces availability.recurring = true.';



CREATE TABLE IF NOT EXISTS "public"."staff_service" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "staff_id" "uuid" NOT NULL,
    "service_id" "uuid" NOT NULL,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "location_id" "uuid" NOT NULL
);

ALTER TABLE ONLY "public"."staff_service" FORCE ROW LEVEL SECURITY;


ALTER TABLE "public"."staff_service" OWNER TO "postgres";


COMMENT ON COLUMN "public"."staff_service"."location_id" IS 'Phase 1 still company-scoped app writes (trigger fills from primary location). Enables per-shop "I do keratin only at A" once apps/UI send location_id.';



CREATE TABLE IF NOT EXISTS "public"."staff_service_variant" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "staff_id" "uuid" NOT NULL,
    "service_variant_id" "uuid" NOT NULL,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "location_id" "uuid" NOT NULL
);

ALTER TABLE ONLY "public"."staff_service_variant" FORCE ROW LEVEL SECURITY;


ALTER TABLE "public"."staff_service_variant" OWNER TO "postgres";


COMMENT ON COLUMN "public"."staff_service_variant"."location_id" IS 'Phase 1 still company-scoped app writes (trigger fills from primary location). Enables per-shop variant offer once apps/UI send location_id.';



CREATE TABLE IF NOT EXISTS "public"."stripe_event" (
    "event_id" "text" NOT NULL,
    "type" "text" NOT NULL,
    "livemode" boolean NOT NULL,
    "processed_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."stripe_event" OWNER TO "postgres";


COMMENT ON TABLE "public"."stripe_event" IS 'Idempotency ledger for Stripe webhook events; written only by payment-webhook (service_role).';



CREATE TABLE IF NOT EXISTS "public"."subscriptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "stripe_subscription_id" "text",
    "stripe_customer_id" "text",
    "status" "text",
    "metadata" "jsonb",
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone,
    "company_id" "uuid",
    "start_date" timestamp without time zone,
    "current_period_start" timestamp without time zone,
    "current_period_end" timestamp without time zone,
    "canceled_at" timestamp without time zone,
    "plan_id" "text",
    "cancel_at_period_end" boolean
);


ALTER TABLE "public"."subscriptions" OWNER TO "postgres";


ALTER TABLE ONLY "pgflow"."deps"
    ADD CONSTRAINT "deps_pkey" PRIMARY KEY ("flow_slug", "dep_slug", "step_slug");



ALTER TABLE ONLY "pgflow"."flows"
    ADD CONSTRAINT "flows_pkey" PRIMARY KEY ("flow_slug");



ALTER TABLE ONLY "pgflow"."runs"
    ADD CONSTRAINT "runs_pkey" PRIMARY KEY ("run_id");



ALTER TABLE ONLY "pgflow"."step_states"
    ADD CONSTRAINT "step_states_pkey" PRIMARY KEY ("run_id", "step_slug");



ALTER TABLE ONLY "pgflow"."step_tasks"
    ADD CONSTRAINT "step_tasks_pkey" PRIMARY KEY ("run_id", "step_slug", "task_index");



ALTER TABLE ONLY "pgflow"."steps"
    ADD CONSTRAINT "steps_flow_slug_step_index_key" UNIQUE ("flow_slug", "step_index");



ALTER TABLE ONLY "pgflow"."steps"
    ADD CONSTRAINT "steps_pkey" PRIMARY KEY ("flow_slug", "step_slug");



ALTER TABLE ONLY "pgflow"."worker_functions"
    ADD CONSTRAINT "worker_functions_pkey" PRIMARY KEY ("function_name");



ALTER TABLE ONLY "pgflow"."workers"
    ADD CONSTRAINT "workers_pkey" PRIMARY KEY ("worker_id");



ALTER TABLE ONLY "pgflow_telemetry"."job_registry"
    ADD CONSTRAINT "job_registry_pkey" PRIMARY KEY ("jobname");



ALTER TABLE ONLY "pgflow_telemetry"."sent_reports"
    ADD CONSTRAINT "sent_reports_pkey" PRIMARY KEY ("day");



ALTER TABLE ONLY "public"."appointment_access_token"
    ADD CONSTRAINT "appointment_access_token_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."appointment"
    ADD CONSTRAINT "appointment_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."appointment_segment"
    ADD CONSTRAINT "appointment_segment_appt_seq_key" UNIQUE ("appointment_id", "sequence");



ALTER TABLE ONLY "public"."appointment_segment_phase"
    ADD CONSTRAINT "appointment_segment_phase_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."appointment_segment_phase"
    ADD CONSTRAINT "appointment_segment_phase_seg_seq_key" UNIQUE ("appointment_segment_id", "sequence");



ALTER TABLE ONLY "public"."appointment_segment"
    ADD CONSTRAINT "appointment_segment_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."booking_hold"
    ADD CONSTRAINT "booking_hold_active_no_overlap" EXCLUDE USING "gist" ("staff_id" WITH =, "tstzrange"("starts_at", "ends_at") WITH &&) WHERE (("status" = 'active'::"text"));



ALTER TABLE ONLY "public"."booking_hold"
    ADD CONSTRAINT "booking_hold_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."client"
    ADD CONSTRAINT "client_email_key" UNIQUE ("email");



ALTER TABLE ONLY "public"."client_location"
    ADD CONSTRAINT "client_location_pkey" PRIMARY KEY ("client_id", "location_id");



ALTER TABLE ONLY "public"."client_notes"
    ADD CONSTRAINT "client_notes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."client"
    ADD CONSTRAINT "client_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."company_integrations"
    ADD CONSTRAINT "company_integrations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."company_membership"
    ADD CONSTRAINT "company_membership_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."company_membership"
    ADD CONSTRAINT "company_membership_user_id_company_id_key" UNIQUE ("user_id", "company_id");



ALTER TABLE ONLY "public"."company_payment_account"
    ADD CONSTRAINT "company_payment_account_pkey" PRIMARY KEY ("company_id");



ALTER TABLE ONLY "public"."company_payment_account"
    ADD CONSTRAINT "company_payment_account_provider_account_id_key" UNIQUE ("provider_account_id");



ALTER TABLE ONLY "public"."company_setup"
    ADD CONSTRAINT "company_setup_company_id_key" UNIQUE ("company_id");



ALTER TABLE ONLY "public"."company_setup"
    ADD CONSTRAINT "company_setup_location_id_key" UNIQUE ("location_id");



ALTER TABLE ONLY "public"."company_setup"
    ADD CONSTRAINT "company_setup_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."company"
    ADD CONSTRAINT "company_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."company"
    ADD CONSTRAINT "department_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."deposit_policy"
    ADD CONSTRAINT "deposit_policy_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."invitation"
    ADD CONSTRAINT "invitation_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."location_marketplace_category"
    ADD CONSTRAINT "location_marketplace_category_pkey" PRIMARY KEY ("location_id", "marketplace_category_id");



ALTER TABLE ONLY "public"."location_membership"
    ADD CONSTRAINT "location_membership_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."location_membership"
    ADD CONSTRAINT "location_membership_user_id_location_id_key" UNIQUE ("user_id", "location_id");



ALTER TABLE ONLY "public"."location"
    ADD CONSTRAINT "location_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."location_service"
    ADD CONSTRAINT "location_service_pkey" PRIMARY KEY ("location_id", "service_id");



ALTER TABLE ONLY "public"."marketplace_category"
    ADD CONSTRAINT "marketplace_category_name_key" UNIQUE ("name");



ALTER TABLE ONLY "public"."marketplace_category"
    ADD CONSTRAINT "marketplace_category_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."marketplace_category"
    ADD CONSTRAINT "marketplace_category_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."marketplace_category"
    ADD CONSTRAINT "marketplace_category_sort_order_key" UNIQUE ("sort_order");



ALTER TABLE ONLY "public"."marketplace_category_translation"
    ADD CONSTRAINT "marketplace_category_translation_pkey" PRIMARY KEY ("marketplace_category_id", "locale");



ALTER TABLE ONLY "public"."marketplace_location_like"
    ADD CONSTRAINT "marketplace_location_like_pkey" PRIMARY KEY ("location_id", "user_id");



ALTER TABLE ONLY "public"."marketplace_media"
    ADD CONSTRAINT "marketplace_media_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."marketplace_search_location"
    ADD CONSTRAINT "marketplace_search_location_pkey" PRIMARY KEY ("location_id");



ALTER TABLE ONLY "public"."marketplace_search_location"
    ADD CONSTRAINT "marketplace_search_location_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."order_item"
    ADD CONSTRAINT "order_item_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."order"
    ADD CONSTRAINT "order_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payment"
    ADD CONSTRAINT "payment_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."permission"
    ADD CONSTRAINT "permission_pkey" PRIMARY KEY ("key");



ALTER TABLE ONLY "public"."product_category"
    ADD CONSTRAINT "product_category_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."product_line"
    ADD CONSTRAINT "product_line_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."product"
    ADD CONSTRAINT "product_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."rate_limit_counter"
    ADD CONSTRAINT "rate_limit_counter_pkey" PRIMARY KEY ("key");



ALTER TABLE ONLY "public"."referral_code"
    ADD CONSTRAINT "referral_code_company_code_referrer_key" UNIQUE ("company_id", "code", "referrer_client_id");



ALTER TABLE ONLY "public"."referral_code"
    ADD CONSTRAINT "referral_code_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."referral_redemption"
    ADD CONSTRAINT "referral_redemption_company_referred_client_key" UNIQUE ("company_id", "referred_client_id");



ALTER TABLE ONLY "public"."referral_redemption"
    ADD CONSTRAINT "referral_redemption_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."role_permission"
    ADD CONSTRAINT "role_permission_pkey" PRIMARY KEY ("role_id", "permission_key");



ALTER TABLE ONLY "public"."role"
    ADD CONSTRAINT "role_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."service"
    ADD CONSTRAINT "service_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."service_translation"
    ADD CONSTRAINT "service_translation_pkey" PRIMARY KEY ("service_id", "locale");



ALTER TABLE ONLY "public"."service_variant_phase"
    ADD CONSTRAINT "service_variant_phase_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."service_variant_phase"
    ADD CONSTRAINT "service_variant_phase_variant_seq_key" UNIQUE ("service_variant_id", "sequence");



ALTER TABLE ONLY "public"."service_variant"
    ADD CONSTRAINT "service_variant_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."service_variant_translation"
    ADD CONSTRAINT "service_variant_translation_pkey" PRIMARY KEY ("service_variant_id", "locale");



ALTER TABLE ONLY "public"."appointment_segment_phase"
    ADD CONSTRAINT "staff_busy_no_overlap" EXCLUDE USING "gist" ("staff_id" WITH =, "tstzrange"("starts_at", "ends_at") WITH &&) WHERE ((("phase_type" = ANY (ARRAY['busy'::"text", 'buffer'::"text"])) AND ("allow_overlap" = false)));



ALTER TABLE ONLY "public"."staff"
    ADD CONSTRAINT "staff_company_slug_unique" UNIQUE ("company_id", "slug");



ALTER TABLE ONLY "public"."staff"
    ADD CONSTRAINT "staff_email_key" UNIQUE ("email");



ALTER TABLE ONLY "public"."staff"
    ADD CONSTRAINT "staff_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_schedule_exception"
    ADD CONSTRAINT "staff_schedule_exception_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_schedule_rule"
    ADD CONSTRAINT "staff_schedule_rule_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_service"
    ADD CONSTRAINT "staff_service_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_service"
    ADD CONSTRAINT "staff_service_staff_location_service_key" UNIQUE ("staff_id", "location_id", "service_id");



ALTER TABLE ONLY "public"."staff_service_variant"
    ADD CONSTRAINT "staff_service_variant_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_service_variant"
    ADD CONSTRAINT "staff_service_variant_staff_location_variant_key" UNIQUE ("staff_id", "location_id", "service_variant_id");



ALTER TABLE ONLY "public"."stripe_event"
    ADD CONSTRAINT "stripe_event_pkey" PRIMARY KEY ("event_id");



ALTER TABLE ONLY "public"."subscriptions"
    ADD CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id");



CREATE INDEX "idx_deps_by_flow_dep" ON "pgflow"."deps" USING "btree" ("flow_slug", "dep_slug");



CREATE INDEX "idx_deps_by_flow_step" ON "pgflow"."deps" USING "btree" ("flow_slug", "step_slug");



CREATE UNIQUE INDEX "idx_flows_normalized_slug" ON "pgflow"."flows" USING "btree" ("lower"("flow_slug"));



CREATE INDEX "idx_runs_flow_slug" ON "pgflow"."runs" USING "btree" ("flow_slug");



CREATE INDEX "idx_runs_started_at" ON "pgflow"."runs" USING "btree" ("started_at");



CREATE INDEX "idx_runs_status" ON "pgflow"."runs" USING "btree" ("status");



CREATE INDEX "idx_step_states_failed" ON "pgflow"."step_states" USING "btree" ("run_id", "step_slug") WHERE ("status" = 'failed'::"text");



CREATE INDEX "idx_step_states_flow_slug" ON "pgflow"."step_states" USING "btree" ("flow_slug");



CREATE INDEX "idx_step_states_ready" ON "pgflow"."step_states" USING "btree" ("run_id", "status", "remaining_deps") WHERE (("status" = 'created'::"text") AND ("remaining_deps" = 0));



CREATE INDEX "idx_step_states_run_id" ON "pgflow"."step_states" USING "btree" ("run_id");



CREATE INDEX "idx_step_states_skipped" ON "pgflow"."step_states" USING "btree" ("run_id", "step_slug") WHERE ("status" = 'skipped'::"text");



CREATE INDEX "idx_step_tasks_completed" ON "pgflow"."step_tasks" USING "btree" ("run_id", "step_slug") WHERE ("status" = 'completed'::"text");



CREATE INDEX "idx_step_tasks_failed" ON "pgflow"."step_tasks" USING "btree" ("run_id", "step_slug") WHERE ("status" = 'failed'::"text");



CREATE INDEX "idx_step_tasks_flow_run_step" ON "pgflow"."step_tasks" USING "btree" ("flow_slug", "run_id", "step_slug");



CREATE INDEX "idx_step_tasks_last_worker" ON "pgflow"."step_tasks" USING "btree" ("last_worker_id") WHERE ("status" = 'started'::"text");



CREATE UNIQUE INDEX "idx_step_tasks_queue_message" ON "pgflow"."step_tasks" USING "btree" ("queue_name", "message_id") WHERE ("message_id" IS NOT NULL);



CREATE INDEX "idx_step_tasks_queued" ON "pgflow"."step_tasks" USING "btree" ("run_id", "step_slug") WHERE ("status" = 'queued'::"text");



CREATE INDEX "idx_step_tasks_queued_msg" ON "pgflow"."step_tasks" USING "btree" ("message_id") WHERE ("status" = 'queued'::"text");



CREATE INDEX "idx_step_tasks_started" ON "pgflow"."step_tasks" USING "btree" ("started_at") WHERE ("status" = 'started'::"text");



CREATE UNIQUE INDEX "idx_steps_normalized_slug" ON "pgflow"."steps" USING "btree" ("flow_slug", "lower"("step_slug"));



CREATE INDEX "idx_workers_heartbeat" ON "pgflow"."workers" USING "btree" ("last_heartbeat_at");



CREATE INDEX "idx_workers_queue_name" ON "pgflow"."workers" USING "btree" ("queue_name");



CREATE INDEX "idx_workers_started_at" ON "pgflow"."workers" USING "btree" ("started_at");



CREATE INDEX "idx_workers_stopped_at" ON "pgflow"."workers" USING "btree" ("stopped_at");



CREATE INDEX "appointment_access_token_expiry_idx" ON "public"."appointment_access_token" USING "btree" ("expires_at");



CREATE INDEX "appointment_access_token_lookup_idx" ON "public"."appointment_access_token" USING "btree" ("appointment_id", "token_hash");



CREATE INDEX "appointment_company_id_staff_id_start_end_idx" ON "public"."appointment" USING "btree" ("company_id", "staff_id", "start", "end");



CREATE INDEX "appointment_location_id_start_idx" ON "public"."appointment" USING "btree" ("location_id", "start");



CREATE INDEX "appointment_pending_deposit_hold_expires_idx" ON "public"."appointment" USING "btree" ("hold_expires_at") WHERE (("status" = 'pending_deposit'::"text") AND ("is_canceled" = false));



CREATE INDEX "appointment_segment_appointment_id_idx" ON "public"."appointment_segment" USING "btree" ("appointment_id");



CREATE INDEX "appointment_segment_company_id_idx" ON "public"."appointment_segment" USING "btree" ("company_id");



CREATE INDEX "appointment_segment_location_id_staff_id_starts_at_idx" ON "public"."appointment_segment" USING "btree" ("location_id", "staff_id", "starts_at");



CREATE INDEX "appointment_segment_phase_company_id_idx" ON "public"."appointment_segment_phase" USING "btree" ("company_id");



CREATE INDEX "appointment_segment_phase_location_id_idx" ON "public"."appointment_segment_phase" USING "btree" ("location_id");



CREATE INDEX "appointment_segment_phase_segment_id_idx" ON "public"."appointment_segment_phase" USING "btree" ("appointment_segment_id");



CREATE INDEX "appointment_segment_phase_staff_id_idx" ON "public"."appointment_segment_phase" USING "btree" ("staff_id");



CREATE INDEX "appointment_segment_staff_id_idx" ON "public"."appointment_segment" USING "btree" ("staff_id");



CREATE INDEX "booking_hold_active_expires_at_idx" ON "public"."booking_hold" USING "btree" ("expires_at") WHERE ("status" = 'active'::"text");



CREATE INDEX "booking_hold_company_id_idx" ON "public"."booking_hold" USING "btree" ("company_id");



CREATE INDEX "booking_hold_staff_id_expires_at_idx" ON "public"."booking_hold" USING "btree" ("staff_id", "expires_at");



CREATE INDEX "booking_hold_status_expires_at_idx" ON "public"."booking_hold" USING "btree" ("status", "expires_at");



CREATE UNIQUE INDEX "booking_hold_stripe_checkout_session_id_uidx" ON "public"."booking_hold" USING "btree" ("stripe_checkout_session_id") WHERE ("stripe_checkout_session_id" IS NOT NULL);



CREATE INDEX "client_email_lower_idx" ON "public"."client" USING "btree" ("lower"("email")) WHERE ("email" IS NOT NULL);



CREATE INDEX "client_location_location_id_idx" ON "public"."client_location" USING "btree" ("location_id");



CREATE INDEX "client_user_id_idx" ON "public"."client" USING "btree" ("user_id") WHERE ("user_id" IS NOT NULL);



CREATE UNIQUE INDEX "company_membership_user_company_uidx" ON "public"."company_membership" USING "btree" ("user_id", "company_id");



CREATE INDEX "company_membership_user_id_idx" ON "public"."company_membership" USING "btree" ("user_id");



CREATE INDEX "company_setup_user_id_idx" ON "public"."company_setup" USING "btree" ("user_id");



CREATE UNIQUE INDEX "company_setup_user_idempotency_key" ON "public"."company_setup" USING "btree" ("user_id", "idempotency_key") WHERE ("idempotency_key" IS NOT NULL);



CREATE UNIQUE INDEX "deposit_policy_company_default_rule_uidx" ON "public"."deposit_policy" USING "btree" ("company_id", "rule_type") WHERE (("service_id" IS NULL) AND "is_active");



CREATE INDEX "deposit_policy_company_id_idx" ON "public"."deposit_policy" USING "btree" ("company_id") WHERE "is_active";



CREATE UNIQUE INDEX "deposit_policy_company_service_rule_uidx" ON "public"."deposit_policy" USING "btree" ("company_id", "service_id", "rule_type") WHERE (("service_id" IS NOT NULL) AND "is_active");



CREATE INDEX "idx_client_search_vector" ON "public"."client" USING "gin" ("search_vector");



CREATE INDEX "idx_company_lower_name" ON "public"."company" USING "btree" ("lower"("name"));



CREATE INDEX "idx_staff_status" ON "public"."staff" USING "btree" ("status");



CREATE INDEX "invitation_company_status_idx" ON "public"."invitation" USING "btree" ("company_id", "status");



CREATE INDEX "invitation_expires_at_idx" ON "public"."invitation" USING "btree" ("expires_at") WHERE ("status" = 'pending'::"text");



CREATE UNIQUE INDEX "invitation_pending_company_email_idx" ON "public"."invitation" USING "btree" ("company_id", "lower"("email")) WHERE ("status" = 'pending'::"text");



CREATE UNIQUE INDEX "invitation_pending_target_key" ON "public"."invitation" USING "btree" ("company_id", "lower"("email"), COALESCE("location_id", '00000000-0000-0000-0000-000000000000'::"uuid")) WHERE ("status" = 'pending'::"text");



CREATE INDEX "invitation_staff_id_idx" ON "public"."invitation" USING "btree" ("staff_id") WHERE ("staff_id" IS NOT NULL);



CREATE UNIQUE INDEX "invitation_token_hash_idx" ON "public"."invitation" USING "btree" ("token_hash") WHERE ("token_hash" IS NOT NULL);



CREATE UNIQUE INDEX "invitation_token_hash_key" ON "public"."invitation" USING "btree" ("token_hash") WHERE ("token_hash" IS NOT NULL);



CREATE INDEX "location_company_id_idx" ON "public"."location" USING "btree" ("company_id");



CREATE UNIQUE INDEX "location_company_id_slug_key" ON "public"."location" USING "btree" ("company_id", "slug");



CREATE INDEX "location_geo_location_gix" ON "public"."location" USING "gist" ("geo_location");



CREATE INDEX "location_listed_active_idx" ON "public"."location" USING "btree" ("id") WHERE ("is_listed" AND "is_active");



CREATE UNIQUE INDEX "location_listed_slug_key" ON "public"."location" USING "btree" ("lower"("slug")) WHERE ("is_listed" AND ("slug" IS NOT NULL));



CREATE INDEX "location_marketplace_category_category_id_idx" ON "public"."location_marketplace_category" USING "btree" ("marketplace_category_id");



CREATE INDEX "location_membership_location_id_idx" ON "public"."location_membership" USING "btree" ("location_id");



CREATE INDEX "location_membership_staff_id_idx" ON "public"."location_membership" USING "btree" ("staff_id");



CREATE INDEX "location_membership_user_id_active_idx" ON "public"."location_membership" USING "btree" ("user_id") WHERE "is_active";



CREATE UNIQUE INDEX "location_membership_user_location_uidx" ON "public"."location_membership" USING "btree" ("user_id", "location_id") WHERE ("user_id" IS NOT NULL);



CREATE INDEX "location_name_trgm_idx" ON "public"."location" USING "gin" ("lower"("name") "extensions"."gin_trgm_ops");



CREATE UNIQUE INDEX "location_one_primary_per_company" ON "public"."location" USING "btree" ("company_id") WHERE "is_primary";



CREATE INDEX "location_service_service_id_idx" ON "public"."location_service" USING "btree" ("service_id");



CREATE INDEX "marketplace_category_active_sort_idx" ON "public"."marketplace_category" USING "btree" ("sort_order") WHERE "is_active";



CREATE INDEX "marketplace_category_name_trgm_idx" ON "public"."marketplace_category" USING "gin" ("lower"("name") "extensions"."gin_trgm_ops");



CREATE INDEX "marketplace_category_parent_id_idx" ON "public"."marketplace_category" USING "btree" ("parent_id");



CREATE INDEX "marketplace_category_translation_name_trgm_idx" ON "public"."marketplace_category_translation" USING "gin" ("lower"("name") "extensions"."gin_trgm_ops");



CREATE INDEX "marketplace_location_like_user_id_idx" ON "public"."marketplace_location_like" USING "btree" ("user_id");



CREATE INDEX "marketplace_media_company_id_idx" ON "public"."marketplace_media" USING "btree" ("company_id");



CREATE INDEX "marketplace_media_location_sort_idx" ON "public"."marketplace_media" USING "btree" ("location_id", "sort_order", "id");



CREATE INDEX "marketplace_search_location_category_ids_idx" ON "public"."marketplace_search_location" USING "gin" ("category_ids");



CREATE INDEX "marketplace_search_location_company_id_idx" ON "public"."marketplace_search_location" USING "btree" ("company_id");



CREATE INDEX "marketplace_search_location_coordinates_gix" ON "public"."marketplace_search_location" USING "gist" ("coordinates");



CREATE INDEX "marketplace_search_location_name_trgm_gist" ON "public"."marketplace_search_location" USING "gist" ("lower"("name") "extensions"."gist_trgm_ops");



CREATE INDEX "marketplace_search_location_search_text_trgm_idx" ON "public"."marketplace_search_location" USING "gin" ("search_text" "extensions"."gin_trgm_ops");



CREATE INDEX "marketplace_search_location_search_vector_idx" ON "public"."marketplace_search_location" USING "gin" ("search_vector");



CREATE INDEX "order_company_id_idx" ON "public"."order" USING "btree" ("company_id");



CREATE INDEX "order_item_appointment_segment_id_idx" ON "public"."order_item" USING "btree" ("appointment_segment_id");



CREATE INDEX "order_item_company_id_idx" ON "public"."order_item" USING "btree" ("company_id");



CREATE INDEX "order_item_location_id_idx" ON "public"."order_item" USING "btree" ("location_id");



CREATE INDEX "order_item_order_id_idx" ON "public"."order_item" USING "btree" ("order_id");



CREATE INDEX "order_item_product_id_idx" ON "public"."order_item" USING "btree" ("product_id");



CREATE INDEX "order_item_service_id_idx" ON "public"."order_item" USING "btree" ("service_id");



CREATE INDEX "order_item_service_variant_id_idx" ON "public"."order_item" USING "btree" ("service_variant_id");



CREATE INDEX "order_location_id_idx" ON "public"."order" USING "btree" ("location_id");



CREATE INDEX "payment_appointment_id_idx" ON "public"."payment" USING "btree" ("appointment_id");



CREATE INDEX "payment_booking_hold_id_idx" ON "public"."payment" USING "btree" ("booking_hold_id") WHERE ("booking_hold_id" IS NOT NULL);



CREATE INDEX "payment_company_id_idx" ON "public"."payment" USING "btree" ("company_id");



CREATE INDEX "payment_location_id_idx" ON "public"."payment" USING "btree" ("location_id");



CREATE INDEX "payment_order_id_idx" ON "public"."payment" USING "btree" ("order_id");



CREATE INDEX "product_company_id_idx" ON "public"."product" USING "btree" ("company_id");



CREATE INDEX "referral_code_company_code_idx" ON "public"."referral_code" USING "btree" ("company_id", "code");



CREATE INDEX "referral_redemption_company_referral_code_idx" ON "public"."referral_redemption" USING "btree" ("company_id", "referral_code_id");



CREATE INDEX "referral_redemption_company_referrer_client_idx" ON "public"."referral_redemption" USING "btree" ("company_id", "referrer_client_id");



CREATE UNIQUE INDEX "role_company_name_key" ON "public"."role" USING "btree" ("company_id", "name") WHERE ("company_id" IS NOT NULL);



CREATE UNIQUE INDEX "role_system_name_key" ON "public"."role" USING "btree" ("name") WHERE "is_system";



CREATE INDEX "service_company_id_idx" ON "public"."service" USING "btree" ("company_id");



CREATE INDEX "service_name_trgm_idx" ON "public"."service" USING "gin" ("lower"("name") "extensions"."gin_trgm_ops");



CREATE INDEX "service_variant_company_id_idx" ON "public"."service_variant" USING "btree" ("company_id");



CREATE INDEX "service_variant_phase_company_id_idx" ON "public"."service_variant_phase" USING "btree" ("company_id");



CREATE INDEX "service_variant_phase_variant_id_idx" ON "public"."service_variant_phase" USING "btree" ("service_variant_id");



CREATE INDEX "service_variant_service_id_idx" ON "public"."service_variant" USING "btree" ("service_id");



CREATE INDEX "staff_schedule_exception_company_id_idx" ON "public"."staff_schedule_exception" USING "btree" ("company_id");



CREATE INDEX "staff_schedule_exception_location_id_idx" ON "public"."staff_schedule_exception" USING "btree" ("location_id");



CREATE INDEX "staff_schedule_exception_staff_idx" ON "public"."staff_schedule_exception" USING "btree" ("staff_id", "starts_at");



CREATE INDEX "staff_schedule_rule_company_id_idx" ON "public"."staff_schedule_rule" USING "btree" ("company_id");



CREATE INDEX "staff_schedule_rule_location_id_staff_id_day_of_week_idx" ON "public"."staff_schedule_rule" USING "btree" ("location_id", "staff_id", "day_of_week");



CREATE INDEX "staff_schedule_rule_staff_dow_idx" ON "public"."staff_schedule_rule" USING "btree" ("staff_id", "day_of_week");



CREATE INDEX "staff_service_company_id_idx" ON "public"."staff_service" USING "btree" ("company_id");



CREATE INDEX "staff_service_location_id_service_id_idx" ON "public"."staff_service" USING "btree" ("location_id", "service_id");



CREATE INDEX "staff_service_location_id_staff_id_idx" ON "public"."staff_service" USING "btree" ("location_id", "staff_id");



CREATE INDEX "staff_service_variant_company_id_idx" ON "public"."staff_service_variant" USING "btree" ("company_id");



CREATE INDEX "staff_service_variant_location_id_service_variant_id_idx" ON "public"."staff_service_variant" USING "btree" ("location_id", "service_variant_id");



CREATE INDEX "staff_service_variant_location_id_staff_id_idx" ON "public"."staff_service_variant" USING "btree" ("location_id", "staff_id");



CREATE UNIQUE INDEX "staff_user_id_unique" ON "public"."staff" USING "btree" ("user_id") WHERE ("user_id" IS NOT NULL);



CREATE OR REPLACE TRIGGER "appointment_confirmation_enqueue" AFTER INSERT ON "public"."appointment" REFERENCING NEW TABLE AS "new_appointments" FOR EACH STATEMENT EXECUTE FUNCTION "public"."enqueue_appointment_confirmation"();



CREATE OR REPLACE TRIGGER "appointment_insert_sync_timetree_create" AFTER INSERT ON "public"."appointment" FOR EACH ROW EXECUTE FUNCTION "supabase_functions"."http_request"('https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/timetree-sync-create', 'POST', '{"Content-Type":"application/json","x-internal-secret":"__INTERNAL_WEBHOOK_SECRET__"}', '{}', '5000');



CREATE OR REPLACE TRIGGER "appointment_update_enqueue" AFTER UPDATE ON "public"."appointment" REFERENCING OLD TABLE AS "old_appointments" NEW TABLE AS "new_appointments" FOR EACH STATEMENT EXECUTE FUNCTION "public"."enqueue_appointment_update"();



CREATE OR REPLACE TRIGGER "appointment_update_sync_timetree_cancel" AFTER UPDATE ON "public"."appointment" FOR EACH ROW EXECUTE FUNCTION "supabase_functions"."http_request"('https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/timetree-sync-delete', 'POST', '{"Content-Type":"application/json","x-internal-secret":"__INTERNAL_WEBHOOK_SECRET__"}', '{}', '5000');



CREATE OR REPLACE TRIGGER "appointment_update_sync_timetree_update" AFTER UPDATE ON "public"."appointment" FOR EACH ROW EXECUTE FUNCTION "supabase_functions"."http_request"('https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/timetree-sync-update', 'POST', '{"Content-Type":"application/json","x-internal-secret":"__INTERNAL_WEBHOOK_SECRET__"}', '{}', '5000');



CREATE OR REPLACE TRIGGER "client_guard_user_id" BEFORE INSERT OR UPDATE OF "user_id" ON "public"."client" FOR EACH ROW EXECUTE FUNCTION "private"."guard_client_user_id"();



CREATE OR REPLACE TRIGGER "deposit_policy_same_company" BEFORE INSERT OR UPDATE OF "company_id", "service_id" ON "public"."deposit_policy" FOR EACH ROW EXECUTE FUNCTION "private"."deposit_policy_same_company"();



CREATE OR REPLACE TRIGGER "enforce_location_product_rules" BEFORE INSERT OR DELETE OR UPDATE ON "public"."location" FOR EACH ROW EXECUTE FUNCTION "private"."enforce_location_product_rules"();



CREATE OR REPLACE TRIGGER "enforce_membership_role_scope" BEFORE INSERT OR UPDATE OF "role_id" ON "public"."company_membership" FOR EACH ROW EXECUTE FUNCTION "private"."enforce_membership_role_scope"();



CREATE OR REPLACE TRIGGER "enforce_membership_role_scope" BEFORE INSERT OR UPDATE OF "role_id" ON "public"."location_membership" FOR EACH ROW EXECUTE FUNCTION "private"."enforce_membership_role_scope"();



CREATE OR REPLACE TRIGGER "keep_in_setup_location_private" BEFORE INSERT OR UPDATE OF "is_active", "is_listed", "company_id" ON "public"."location" FOR EACH ROW EXECUTE FUNCTION "private"."keep_in_setup_location_private"();



CREATE OR REPLACE TRIGGER "marketplace_sync_location_category" AFTER INSERT OR DELETE ON "public"."location_marketplace_category" FOR EACH ROW EXECUTE FUNCTION "supabase_functions"."http_request"('https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/marketplace-sync', 'POST', '{"Content-Type":"application/json","Authorization":"Bearer __MARKETPLACE_WEBHOOK_SECRET__"}', '{}', '15000');



CREATE OR REPLACE TRIGGER "marketplace_sync_location_service" AFTER INSERT OR DELETE ON "public"."location_service" FOR EACH ROW EXECUTE FUNCTION "supabase_functions"."http_request"('https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/marketplace-sync', 'POST', '{"Content-Type":"application/json","Authorization":"Bearer __MARKETPLACE_WEBHOOK_SECRET__"}', '{}', '15000');



CREATE OR REPLACE TRIGGER "marketplace_sync_location_update" AFTER UPDATE ON "public"."location" FOR EACH ROW WHEN ((("old"."is_listed" IS DISTINCT FROM "new"."is_listed") OR ("old"."is_active" IS DISTINCT FROM "new"."is_active") OR ("old"."slug" IS DISTINCT FROM "new"."slug") OR ("old"."name" IS DISTINCT FROM "new"."name") OR ("old"."city" IS DISTINCT FROM "new"."city") OR ("old"."street" IS DISTINCT FROM "new"."street") OR ("old"."postal_code" IS DISTINCT FROM "new"."postal_code") OR ("old"."image_url" IS DISTINCT FROM "new"."image_url") OR (("old"."geo_location")::"bytea" IS DISTINCT FROM ("new"."geo_location")::"bytea"))) EXECUTE FUNCTION "supabase_functions"."http_request"('https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/marketplace-sync', 'POST', '{"Content-Type":"application/json","Authorization":"Bearer __MARKETPLACE_WEBHOOK_SECRET__"}', '{}', '15000');



CREATE OR REPLACE TRIGGER "marketplace_sync_location_write" AFTER INSERT OR DELETE ON "public"."location" FOR EACH ROW EXECUTE FUNCTION "supabase_functions"."http_request"('https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/marketplace-sync', 'POST', '{"Content-Type":"application/json","Authorization":"Bearer __MARKETPLACE_WEBHOOK_SECRET__"}', '{}', '15000');



CREATE OR REPLACE TRIGGER "marketplace_sync_service_translation" AFTER INSERT OR DELETE OR UPDATE ON "public"."service_translation" FOR EACH ROW EXECUTE FUNCTION "supabase_functions"."http_request"('https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/marketplace-sync', 'POST', '{"Content-Type":"application/json","Authorization":"Bearer __MARKETPLACE_WEBHOOK_SECRET__"}', '{}', '15000');



CREATE OR REPLACE TRIGGER "marketplace_sync_service_update" AFTER UPDATE ON "public"."service" FOR EACH ROW WHEN ((("old"."name" IS DISTINCT FROM "new"."name") OR ("old"."is_active" IS DISTINCT FROM "new"."is_active") OR ("old"."is_deleted" IS DISTINCT FROM "new"."is_deleted") OR ("old"."is_marketplace_visible" IS DISTINCT FROM "new"."is_marketplace_visible"))) EXECUTE FUNCTION "supabase_functions"."http_request"('https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/marketplace-sync', 'POST', '{"Content-Type":"application/json","Authorization":"Bearer __MARKETPLACE_WEBHOOK_SECRET__"}', '{}', '15000');



CREATE OR REPLACE TRIGGER "marketplace_sync_service_variant_translation" AFTER INSERT OR DELETE OR UPDATE ON "public"."service_variant_translation" FOR EACH ROW EXECUTE FUNCTION "supabase_functions"."http_request"('https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/marketplace-sync', 'POST', '{"Content-Type":"application/json","Authorization":"Bearer __MARKETPLACE_WEBHOOK_SECRET__"}', '{}', '15000');



CREATE OR REPLACE TRIGGER "marketplace_sync_service_write" AFTER INSERT OR DELETE ON "public"."service" FOR EACH ROW EXECUTE FUNCTION "supabase_functions"."http_request"('https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/marketplace-sync', 'POST', '{"Content-Type":"application/json","Authorization":"Bearer __MARKETPLACE_WEBHOOK_SECRET__"}', '{}', '15000');



CREATE OR REPLACE TRIGGER "order_item_created_enqueue" AFTER INSERT ON "public"."order_item" REFERENCING NEW TABLE AS "new_order_items" FOR EACH STATEMENT EXECUTE FUNCTION "public"."enqueue_order_item_created"();



CREATE OR REPLACE TRIGGER "order_item_deleted_enqueue" AFTER DELETE ON "public"."order_item" REFERENCING OLD TABLE AS "old_order_items" FOR EACH STATEMENT EXECUTE FUNCTION "public"."enqueue_order_item_deleted"();



CREATE OR REPLACE TRIGGER "order_item_stamp_catalog_price" BEFORE INSERT OR UPDATE OF "product_id", "service_variant_id", "quantity", "unit_price", "discount_amount" ON "public"."order_item" FOR EACH ROW EXECUTE FUNCTION "private"."order_item_stamp_catalog_price"();



CREATE OR REPLACE TRIGGER "order_item_updated_enqueue" AFTER UPDATE ON "public"."order_item" REFERENCING OLD TABLE AS "old_order_items" NEW TABLE AS "new_order_items" FOR EACH STATEMENT EXECUTE FUNCTION "public"."enqueue_order_item_updated"();



CREATE OR REPLACE TRIGGER "payment_created_enqueue" AFTER INSERT ON "public"."payment" REFERENCING NEW TABLE AS "new_payments" FOR EACH STATEMENT EXECUTE FUNCTION "public"."enqueue_payment_created"();



CREATE OR REPLACE TRIGGER "payment_deleted_enqueue" AFTER DELETE ON "public"."payment" REFERENCING OLD TABLE AS "old_payments" FOR EACH STATEMENT EXECUTE FUNCTION "public"."enqueue_payment_deleted"();



CREATE OR REPLACE TRIGGER "payment_normalize_status" BEFORE INSERT OR UPDATE OF "status", "payment_status" ON "public"."payment" FOR EACH ROW EXECUTE FUNCTION "private"."payment_normalize_status"();



CREATE OR REPLACE TRIGGER "payment_updated_enqueue" AFTER UPDATE ON "public"."payment" REFERENCING OLD TABLE AS "old_payments" NEW TABLE AS "new_payments" FOR EACH STATEMENT EXECUTE FUNCTION "public"."enqueue_payment_updated"();



CREATE OR REPLACE TRIGGER "reject_company_membership_while_in_setup" BEFORE INSERT OR UPDATE OF "company_id" ON "public"."company_membership" FOR EACH ROW EXECUTE FUNCTION "private"."reject_membership_while_company_in_setup"();



CREATE OR REPLACE TRIGGER "reject_location_membership_while_in_setup" BEFORE INSERT OR UPDATE OF "location_id" ON "public"."location_membership" FOR EACH ROW EXECUTE FUNCTION "private"."reject_membership_while_company_in_setup"();



CREATE OR REPLACE TRIGGER "sync_company_id_from_location" BEFORE INSERT OR UPDATE OF "location_id" ON "public"."appointment" FOR EACH ROW EXECUTE FUNCTION "private"."sync_company_id_from_location"();



CREATE OR REPLACE TRIGGER "sync_company_id_from_location" BEFORE INSERT OR UPDATE OF "location_id" ON "public"."appointment_segment" FOR EACH ROW EXECUTE FUNCTION "private"."sync_company_id_from_location"();



CREATE OR REPLACE TRIGGER "sync_company_id_from_location" BEFORE INSERT OR UPDATE OF "location_id" ON "public"."appointment_segment_phase" FOR EACH ROW EXECUTE FUNCTION "private"."sync_company_id_from_location"();



CREATE OR REPLACE TRIGGER "sync_company_id_from_location" BEFORE INSERT OR UPDATE OF "location_id" ON "public"."order" FOR EACH ROW EXECUTE FUNCTION "private"."sync_company_id_from_location"();



CREATE OR REPLACE TRIGGER "sync_company_id_from_location" BEFORE INSERT OR UPDATE OF "location_id" ON "public"."order_item" FOR EACH ROW EXECUTE FUNCTION "private"."sync_company_id_from_location"();



CREATE OR REPLACE TRIGGER "sync_company_id_from_location" BEFORE INSERT OR UPDATE OF "location_id" ON "public"."payment" FOR EACH ROW EXECUTE FUNCTION "private"."sync_company_id_from_location"();



CREATE OR REPLACE TRIGGER "sync_company_id_from_location" BEFORE INSERT OR UPDATE OF "location_id" ON "public"."staff_schedule_exception" FOR EACH ROW EXECUTE FUNCTION "private"."sync_company_id_from_location"();



CREATE OR REPLACE TRIGGER "sync_company_id_from_location" BEFORE INSERT OR UPDATE OF "location_id" ON "public"."staff_schedule_rule" FOR EACH ROW EXECUTE FUNCTION "private"."sync_company_id_from_location"();



CREATE OR REPLACE TRIGGER "sync_company_id_from_location" BEFORE INSERT OR UPDATE OF "location_id" ON "public"."staff_service" FOR EACH ROW EXECUTE FUNCTION "private"."sync_company_id_from_location"();



CREATE OR REPLACE TRIGGER "sync_company_id_from_location" BEFORE INSERT OR UPDATE OF "location_id" ON "public"."staff_service_variant" FOR EACH ROW EXECUTE FUNCTION "private"."sync_company_id_from_location"();



CREATE OR REPLACE TRIGGER "sync_company_setup_access" AFTER INSERT OR UPDATE OF "status", "company_id" ON "public"."company_setup" FOR EACH ROW EXECUTE FUNCTION "private"."sync_company_setup_access"();



CREATE OR REPLACE TRIGGER "touch_company_payment_account_updated_at" BEFORE UPDATE ON "public"."company_payment_account" FOR EACH ROW EXECUTE FUNCTION "private"."touch_company_payment_account_updated_at"();



CREATE OR REPLACE TRIGGER "touch_company_setup_updated_at" BEFORE UPDATE ON "public"."company_setup" FOR EACH ROW EXECUTE FUNCTION "private"."touch_company_setup_updated_at"();



ALTER TABLE ONLY "pgflow"."deps"
    ADD CONSTRAINT "deps_flow_slug_dep_slug_fkey" FOREIGN KEY ("flow_slug", "dep_slug") REFERENCES "pgflow"."steps"("flow_slug", "step_slug");



ALTER TABLE ONLY "pgflow"."deps"
    ADD CONSTRAINT "deps_flow_slug_fkey" FOREIGN KEY ("flow_slug") REFERENCES "pgflow"."flows"("flow_slug");



ALTER TABLE ONLY "pgflow"."deps"
    ADD CONSTRAINT "deps_flow_slug_step_slug_fkey" FOREIGN KEY ("flow_slug", "step_slug") REFERENCES "pgflow"."steps"("flow_slug", "step_slug");



ALTER TABLE ONLY "pgflow"."runs"
    ADD CONSTRAINT "runs_flow_slug_fkey" FOREIGN KEY ("flow_slug") REFERENCES "pgflow"."flows"("flow_slug");



ALTER TABLE ONLY "pgflow"."step_states"
    ADD CONSTRAINT "step_states_flow_slug_fkey" FOREIGN KEY ("flow_slug") REFERENCES "pgflow"."flows"("flow_slug");



ALTER TABLE ONLY "pgflow"."step_states"
    ADD CONSTRAINT "step_states_flow_slug_step_slug_fkey" FOREIGN KEY ("flow_slug", "step_slug") REFERENCES "pgflow"."steps"("flow_slug", "step_slug");



ALTER TABLE ONLY "pgflow"."step_states"
    ADD CONSTRAINT "step_states_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "pgflow"."runs"("run_id");



ALTER TABLE ONLY "pgflow"."step_tasks"
    ADD CONSTRAINT "step_tasks_flow_slug_fkey" FOREIGN KEY ("flow_slug") REFERENCES "pgflow"."flows"("flow_slug");



ALTER TABLE ONLY "pgflow"."step_tasks"
    ADD CONSTRAINT "step_tasks_last_worker_id_fkey" FOREIGN KEY ("last_worker_id") REFERENCES "pgflow"."workers"("worker_id") ON DELETE SET NULL;



ALTER TABLE ONLY "pgflow"."step_tasks"
    ADD CONSTRAINT "step_tasks_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "pgflow"."runs"("run_id");



ALTER TABLE ONLY "pgflow"."step_tasks"
    ADD CONSTRAINT "step_tasks_run_id_step_slug_fkey" FOREIGN KEY ("run_id", "step_slug") REFERENCES "pgflow"."step_states"("run_id", "step_slug");



ALTER TABLE ONLY "pgflow"."steps"
    ADD CONSTRAINT "steps_flow_slug_fkey" FOREIGN KEY ("flow_slug") REFERENCES "pgflow"."flows"("flow_slug");



ALTER TABLE ONLY "public"."appointment_access_token"
    ADD CONSTRAINT "appointment_access_token_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointment"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."appointment"
    ADD CONSTRAINT "appointment_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."client"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."appointment"
    ADD CONSTRAINT "appointment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."appointment"
    ADD CONSTRAINT "appointment_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."appointment_segment"
    ADD CONSTRAINT "appointment_segment_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointment"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."appointment_segment"
    ADD CONSTRAINT "appointment_segment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."appointment_segment"
    ADD CONSTRAINT "appointment_segment_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."appointment_segment_phase"
    ADD CONSTRAINT "appointment_segment_phase_appointment_segment_id_fkey" FOREIGN KEY ("appointment_segment_id") REFERENCES "public"."appointment_segment"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."appointment_segment_phase"
    ADD CONSTRAINT "appointment_segment_phase_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."appointment_segment_phase"
    ADD CONSTRAINT "appointment_segment_phase_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."appointment_segment_phase"
    ADD CONSTRAINT "appointment_segment_phase_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id");



ALTER TABLE ONLY "public"."appointment_segment"
    ADD CONSTRAINT "appointment_segment_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id");



ALTER TABLE ONLY "public"."appointment_segment"
    ADD CONSTRAINT "appointment_segment_service_variant_id_fkey" FOREIGN KEY ("service_variant_id") REFERENCES "public"."service_variant"("id");



ALTER TABLE ONLY "public"."appointment_segment"
    ADD CONSTRAINT "appointment_segment_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id");



ALTER TABLE ONLY "public"."appointment"
    ADD CONSTRAINT "appointment_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."booking_hold"
    ADD CONSTRAINT "booking_hold_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."client"("id");



ALTER TABLE ONLY "public"."booking_hold"
    ADD CONSTRAINT "booking_hold_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."booking_hold"
    ADD CONSTRAINT "booking_hold_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id");



ALTER TABLE ONLY "public"."booking_hold"
    ADD CONSTRAINT "booking_hold_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id");



ALTER TABLE ONLY "public"."booking_hold"
    ADD CONSTRAINT "booking_hold_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id");



ALTER TABLE ONLY "public"."client_location"
    ADD CONSTRAINT "client_location_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."client"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."client_location"
    ADD CONSTRAINT "client_location_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."client_notes"
    ADD CONSTRAINT "client_notes_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."client"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."client"
    ADD CONSTRAINT "client_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON UPDATE CASCADE ON DELETE SET NULL;



ALTER TABLE ONLY "public"."company_integrations"
    ADD CONSTRAINT "company_integrations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."company_membership"
    ADD CONSTRAINT "company_membership_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."company_membership"
    ADD CONSTRAINT "company_membership_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "public"."role"("id");



ALTER TABLE ONLY "public"."company_membership"
    ADD CONSTRAINT "company_membership_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."company_payment_account"
    ADD CONSTRAINT "company_payment_account_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."company_setup"
    ADD CONSTRAINT "company_setup_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."company_setup"
    ADD CONSTRAINT "company_setup_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."company_setup"
    ADD CONSTRAINT "company_setup_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."deposit_policy"
    ADD CONSTRAINT "deposit_policy_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."deposit_policy"
    ADD CONSTRAINT "deposit_policy_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."invitation"
    ADD CONSTRAINT "invitation_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."invitation"
    ADD CONSTRAINT "invitation_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."invitation"
    ADD CONSTRAINT "invitation_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "public"."role"("id");



ALTER TABLE ONLY "public"."invitation"
    ADD CONSTRAINT "invitation_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."location"
    ADD CONSTRAINT "location_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."location_marketplace_category"
    ADD CONSTRAINT "location_marketplace_category_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."location_marketplace_category"
    ADD CONSTRAINT "location_marketplace_category_marketplace_category_id_fkey" FOREIGN KEY ("marketplace_category_id") REFERENCES "public"."marketplace_category"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."location_membership"
    ADD CONSTRAINT "location_membership_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."location_membership"
    ADD CONSTRAINT "location_membership_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "public"."role"("id");



ALTER TABLE ONLY "public"."location_membership"
    ADD CONSTRAINT "location_membership_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."location_membership"
    ADD CONSTRAINT "location_membership_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."location_service"
    ADD CONSTRAINT "location_service_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."location_service"
    ADD CONSTRAINT "location_service_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."marketplace_category"
    ADD CONSTRAINT "marketplace_category_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."marketplace_category"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."marketplace_category_translation"
    ADD CONSTRAINT "marketplace_category_translation_marketplace_category_id_fkey" FOREIGN KEY ("marketplace_category_id") REFERENCES "public"."marketplace_category"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."marketplace_location_like"
    ADD CONSTRAINT "marketplace_location_like_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."marketplace_location_like"
    ADD CONSTRAINT "marketplace_location_like_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."marketplace_media"
    ADD CONSTRAINT "marketplace_media_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."marketplace_media"
    ADD CONSTRAINT "marketplace_media_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."marketplace_search_location"
    ADD CONSTRAINT "marketplace_search_location_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."marketplace_search_location"
    ADD CONSTRAINT "marketplace_search_location_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."order"
    ADD CONSTRAINT "order_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."client"("id");



ALTER TABLE ONLY "public"."order_item"
    ADD CONSTRAINT "order_item_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointment"("id");



ALTER TABLE ONLY "public"."order_item"
    ADD CONSTRAINT "order_item_appointment_segment_id_fkey" FOREIGN KEY ("appointment_segment_id") REFERENCES "public"."appointment_segment"("id");



ALTER TABLE ONLY "public"."order_item"
    ADD CONSTRAINT "order_item_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."order_item"
    ADD CONSTRAINT "order_item_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."order"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."order_item"
    ADD CONSTRAINT "order_item_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id");



ALTER TABLE ONLY "public"."order_item"
    ADD CONSTRAINT "order_item_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id");



ALTER TABLE ONLY "public"."order_item"
    ADD CONSTRAINT "order_item_service_variant_id_fkey" FOREIGN KEY ("service_variant_id") REFERENCES "public"."service_variant"("id");



ALTER TABLE ONLY "public"."order"
    ADD CONSTRAINT "order_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payment"
    ADD CONSTRAINT "payment_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointment"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."payment"
    ADD CONSTRAINT "payment_booking_hold_id_fkey" FOREIGN KEY ("booking_hold_id") REFERENCES "public"."booking_hold"("id");



ALTER TABLE ONLY "public"."payment"
    ADD CONSTRAINT "payment_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payment"
    ADD CONSTRAINT "payment_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."order"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."product"
    ADD CONSTRAINT "product_product_category_id_fkey" FOREIGN KEY ("product_category_id") REFERENCES "public"."product_category"("id") ON UPDATE CASCADE ON DELETE SET NULL;



ALTER TABLE ONLY "public"."product"
    ADD CONSTRAINT "product_product_line_id_fkey" FOREIGN KEY ("product_line_id") REFERENCES "public"."product_line"("id") ON UPDATE CASCADE ON DELETE SET NULL;



ALTER TABLE ONLY "public"."referral_code"
    ADD CONSTRAINT "referral_code_referrer_client_id_fkey" FOREIGN KEY ("referrer_client_id") REFERENCES "public"."client"("id") ON UPDATE CASCADE ON DELETE SET NULL;



ALTER TABLE ONLY "public"."referral_redemption"
    ADD CONSTRAINT "referral_redemption_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointment"("id");



ALTER TABLE ONLY "public"."referral_redemption"
    ADD CONSTRAINT "referral_redemption_referral_code_id_fkey" FOREIGN KEY ("referral_code_id") REFERENCES "public"."referral_code"("id");



ALTER TABLE ONLY "public"."referral_redemption"
    ADD CONSTRAINT "referral_redemption_referred_client_id_fkey" FOREIGN KEY ("referred_client_id") REFERENCES "public"."client"("id");



ALTER TABLE ONLY "public"."referral_redemption"
    ADD CONSTRAINT "referral_redemption_referrer_client_id_fkey" FOREIGN KEY ("referrer_client_id") REFERENCES "public"."client"("id");



ALTER TABLE ONLY "public"."role"
    ADD CONSTRAINT "role_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."role_permission"
    ADD CONSTRAINT "role_permission_permission_key_fkey" FOREIGN KEY ("permission_key") REFERENCES "public"."permission"("key") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."role_permission"
    ADD CONSTRAINT "role_permission_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "public"."role"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."service"
    ADD CONSTRAINT "service_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."service_translation"
    ADD CONSTRAINT "service_translation_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."service_variant"
    ADD CONSTRAINT "service_variant_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."service_variant_phase"
    ADD CONSTRAINT "service_variant_phase_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."service_variant_phase"
    ADD CONSTRAINT "service_variant_phase_service_variant_id_fkey" FOREIGN KEY ("service_variant_id") REFERENCES "public"."service_variant"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."service_variant"
    ADD CONSTRAINT "service_variant_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."service_variant_translation"
    ADD CONSTRAINT "service_variant_translation_service_variant_id_fkey" FOREIGN KEY ("service_variant_id") REFERENCES "public"."service_variant"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff"
    ADD CONSTRAINT "staff_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_schedule_exception"
    ADD CONSTRAINT "staff_schedule_exception_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_schedule_exception"
    ADD CONSTRAINT "staff_schedule_exception_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_schedule_exception"
    ADD CONSTRAINT "staff_schedule_exception_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_schedule_rule"
    ADD CONSTRAINT "staff_schedule_rule_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_schedule_rule"
    ADD CONSTRAINT "staff_schedule_rule_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_schedule_rule"
    ADD CONSTRAINT "staff_schedule_rule_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_service"
    ADD CONSTRAINT "staff_service_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_service"
    ADD CONSTRAINT "staff_service_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_service"
    ADD CONSTRAINT "staff_service_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_service"
    ADD CONSTRAINT "staff_service_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_service_variant"
    ADD CONSTRAINT "staff_service_variant_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_service_variant"
    ADD CONSTRAINT "staff_service_variant_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_service_variant"
    ADD CONSTRAINT "staff_service_variant_service_variant_id_fkey" FOREIGN KEY ("service_variant_id") REFERENCES "public"."service_variant"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_service_variant"
    ADD CONSTRAINT "staff_service_variant_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff"
    ADD CONSTRAINT "staff_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."subscriptions"
    ADD CONSTRAINT "subscriptions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON UPDATE RESTRICT ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."subscriptions"
    ADD CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON UPDATE CASCADE ON DELETE CASCADE;



CREATE POLICY "Authenticated read catalog" ON "public"."permission" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Authenticated read catalog" ON "public"."role" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Authenticated read catalog" ON "public"."role_permission" FOR SELECT TO "authenticated" USING (true);



ALTER TABLE "public"."appointment" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "appointment delete (permission)" ON "public"."appointment" FOR DELETE TO "authenticated" USING ("private"."has_permission"('calendar:manage'::"text", "location_id"));



CREATE POLICY "appointment insert (permission)" ON "public"."appointment" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission"('calendar:manage'::"text", "location_id"));



CREATE POLICY "appointment select (membership)" ON "public"."appointment" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "appointment update (permission)" ON "public"."appointment" FOR UPDATE TO "authenticated" USING ("private"."has_permission"('calendar:manage'::"text", "location_id")) WITH CHECK ("private"."has_permission"('calendar:manage'::"text", "location_id"));



ALTER TABLE "public"."appointment_access_token" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."appointment_segment" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "appointment_segment delete (permission)" ON "public"."appointment_segment" FOR DELETE TO "authenticated" USING ("private"."has_permission"('calendar:manage'::"text", "location_id"));



CREATE POLICY "appointment_segment insert (permission)" ON "public"."appointment_segment" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission"('calendar:manage'::"text", "location_id"));



CREATE POLICY "appointment_segment select (membership)" ON "public"."appointment_segment" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "appointment_segment update (permission)" ON "public"."appointment_segment" FOR UPDATE TO "authenticated" USING ("private"."has_permission"('calendar:manage'::"text", "location_id")) WITH CHECK ("private"."has_permission"('calendar:manage'::"text", "location_id"));



ALTER TABLE "public"."appointment_segment_phase" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "appointment_segment_phase delete (permission)" ON "public"."appointment_segment_phase" FOR DELETE TO "authenticated" USING ("private"."has_permission"('calendar:manage'::"text", "location_id"));



CREATE POLICY "appointment_segment_phase insert (permission)" ON "public"."appointment_segment_phase" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission"('calendar:manage'::"text", "location_id"));



CREATE POLICY "appointment_segment_phase select (membership)" ON "public"."appointment_segment_phase" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "appointment_segment_phase update (permission)" ON "public"."appointment_segment_phase" FOR UPDATE TO "authenticated" USING ("private"."has_permission"('calendar:manage'::"text", "location_id")) WITH CHECK ("private"."has_permission"('calendar:manage'::"text", "location_id"));



ALTER TABLE "public"."booking_hold" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "booking_hold select (membership)" ON "public"."booking_hold" FOR SELECT TO "authenticated" USING (("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user")));



CREATE POLICY "booking_hold service_role bypass" ON "public"."booking_hold" TO "service_role" USING (true) WITH CHECK (true);



ALTER TABLE "public"."client" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "client delete (permission)" ON "public"."client" FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."client_location" "cl"
  WHERE (("cl"."client_id" = "client"."id") AND "private"."has_permission"('clients:manage'::"text", "cl"."location_id")))));



CREATE POLICY "client insert (membership)" ON "public"."client" FOR INSERT TO "authenticated" WITH CHECK (((EXISTS ( SELECT 1
   FROM "private"."company_ids_for_user"() "company_ids_for_user"("company_ids_for_user"))) OR (EXISTS ( SELECT 1
   FROM "private"."location_ids_for_user"() "location_ids_for_user"("location_ids_for_user"))) OR (EXISTS ( SELECT 1
   FROM "private"."location_ids_for_user"() "lid"("lid")
  WHERE "private"."has_permission"('clients:manage'::"text", "lid"."lid"))) OR (EXISTS ( SELECT 1
   FROM "private"."company_ids_for_user"() "cid"("cid")
  WHERE "private"."has_permission_for_company"('clients:manage'::"text", "cid"."cid")))));



COMMENT ON POLICY "client insert (membership)" ON "public"."client" IS 'New client insert: caller has company or location membership (or clients:manage). Does not require an existing client_company / client_location row for the new id.';



CREATE POLICY "client select (membership)" ON "public"."client" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."client_location" "cl"
  WHERE (("cl"."client_id" = "client"."id") AND ("cl"."location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user"))))));



CREATE POLICY "client select (own)" ON "public"."client" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "client update (permission)" ON "public"."client" FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."client_location" "cl"
  WHERE (("cl"."client_id" = "client"."id") AND "private"."has_permission"('clients:manage'::"text", "cl"."location_id"))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."client_location" "cl"
  WHERE (("cl"."client_id" = "client"."id") AND "private"."has_permission"('clients:manage'::"text", "cl"."location_id")))));



ALTER TABLE "public"."client_location" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "client_location delete (permission)" ON "public"."client_location" FOR DELETE TO "authenticated" USING ("private"."has_permission"('clients:manage'::"text", "location_id"));



CREATE POLICY "client_location insert (permission)" ON "public"."client_location" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission"('clients:manage'::"text", "location_id"));



CREATE POLICY "client_location select (membership)" ON "public"."client_location" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "client_location update (permission)" ON "public"."client_location" FOR UPDATE TO "authenticated" USING ("private"."has_permission"('clients:manage'::"text", "location_id")) WITH CHECK ("private"."has_permission"('clients:manage'::"text", "location_id"));



ALTER TABLE "public"."client_notes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "client_notes delete (permission)" ON "public"."client_notes" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('clients:manage'::"text", "company_id"));



CREATE POLICY "client_notes insert (permission)" ON "public"."client_notes" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('clients:manage'::"text", "company_id"));



CREATE POLICY "client_notes select (clients:manage)" ON "public"."client_notes" FOR SELECT TO "authenticated" USING ("private"."has_permission_for_company"('clients:manage'::"text", "company_id"));



CREATE POLICY "client_notes update (permission)" ON "public"."client_notes" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('clients:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('clients:manage'::"text", "company_id"));



ALTER TABLE "public"."company" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "company select (membership)" ON "public"."company" FOR SELECT TO "authenticated" USING (("id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user")));



CREATE POLICY "company update (settings:manage)" ON "public"."company" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('settings:manage'::"text", "id")) WITH CHECK ("private"."has_permission_for_company"('settings:manage'::"text", "id"));



ALTER TABLE "public"."company_integrations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "company_integrations delete (permission)" ON "public"."company_integrations" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('settings:manage'::"text", "company_id"));



CREATE POLICY "company_integrations insert (permission)" ON "public"."company_integrations" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('settings:manage'::"text", "company_id"));



CREATE POLICY "company_integrations select (settings:manage)" ON "public"."company_integrations" FOR SELECT TO "authenticated" USING ("private"."has_permission_for_company"('settings:manage'::"text", "company_id"));



CREATE POLICY "company_integrations update (permission)" ON "public"."company_integrations" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('settings:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('settings:manage'::"text", "company_id"));



ALTER TABLE "public"."company_membership" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "company_membership delete (permission)" ON "public"."company_membership" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('staff:manage'::"text", "company_id"));



CREATE POLICY "company_membership insert (permission)" ON "public"."company_membership" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('staff:manage'::"text", "company_id"));



CREATE POLICY "company_membership select (membership)" ON "public"."company_membership" FOR SELECT TO "authenticated" USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) OR ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "company_membership update (permission)" ON "public"."company_membership" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('staff:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('staff:manage'::"text", "company_id"));



ALTER TABLE "public"."company_payment_account" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "company_payment_account delete (billing:manage)" ON "public"."company_payment_account" FOR DELETE TO "authenticated" USING ("private"."has_company_permission"('billing:manage'::"text", "company_id"));



CREATE POLICY "company_payment_account insert (billing:manage)" ON "public"."company_payment_account" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_company_permission"('billing:manage'::"text", "company_id"));



CREATE POLICY "company_payment_account select (membership)" ON "public"."company_payment_account" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "company_payment_account update (billing:manage)" ON "public"."company_payment_account" FOR UPDATE TO "authenticated" USING ("private"."has_company_permission"('billing:manage'::"text", "company_id")) WITH CHECK ("private"."has_company_permission"('billing:manage'::"text", "company_id"));



ALTER TABLE "public"."company_setup" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "company_setup select own" ON "public"."company_setup" FOR SELECT TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



ALTER TABLE "public"."deposit_policy" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "deposit_policy delete (permission)" ON "public"."deposit_policy" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



CREATE POLICY "deposit_policy insert (permission)" ON "public"."deposit_policy" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



CREATE POLICY "deposit_policy select (membership)" ON "public"."deposit_policy" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "deposit_policy update (permission)" ON "public"."deposit_policy" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



ALTER TABLE "public"."invitation" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "invitation select (membership)" ON "public"."invitation" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



ALTER TABLE "public"."location" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "location delete (permission)" ON "public"."location" FOR DELETE TO "authenticated" USING ("private"."has_company_permission"('settings:manage'::"text", "company_id"));



CREATE POLICY "location insert (permission)" ON "public"."location" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_company_permission"('settings:manage'::"text", "company_id"));



CREATE POLICY "location select (anon public booking)" ON "public"."location" FOR SELECT TO "anon" USING (("is_active" = true));



COMMENT ON POLICY "location select (anon public booking)" ON "public"."location" IS 'Public booking location picker. Active shops only. v1 does not require is_listed — every current row is unlisted.';



CREATE POLICY "location select (membership)" ON "public"."location" FOR SELECT TO "authenticated" USING ((("id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")) OR "private"."has_company_permission"('settings:manage'::"text", "company_id")));



CREATE POLICY "location update (permission)" ON "public"."location" FOR UPDATE TO "authenticated" USING ("private"."has_company_permission"('settings:manage'::"text", "company_id")) WITH CHECK ("private"."has_company_permission"('settings:manage'::"text", "company_id"));



ALTER TABLE "public"."location_marketplace_category" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "location_marketplace_category delete (listing)" ON "public"."location_marketplace_category" FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."location" "l"
  WHERE (("l"."id" = "location_marketplace_category"."location_id") AND "private"."has_permission_for_company"('settings:manage'::"text", "l"."company_id")))));



CREATE POLICY "location_marketplace_category insert (listing)" ON "public"."location_marketplace_category" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."location" "l"
  WHERE (("l"."id" = "location_marketplace_category"."location_id") AND "private"."has_permission_for_company"('settings:manage'::"text", "l"."company_id")))));



CREATE POLICY "location_marketplace_category select (membership)" ON "public"."location_marketplace_category" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."location" "l"
  WHERE (("l"."id" = "location_marketplace_category"."location_id") AND ("l"."company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))))));



ALTER TABLE "public"."location_membership" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "location_membership delete (permission)" ON "public"."location_membership" FOR DELETE TO "authenticated" USING (("private"."has_permission"('staff:manage'::"text", "location_id") OR "private"."has_permission_for_company"('staff:manage'::"text", ( SELECT "loc"."company_id"
   FROM "public"."location" "loc"
  WHERE ("loc"."id" = "location_membership"."location_id")))));



CREATE POLICY "location_membership insert (permission)" ON "public"."location_membership" FOR INSERT TO "authenticated" WITH CHECK (("private"."has_permission"('staff:manage'::"text", "location_id") OR "private"."has_permission_for_company"('staff:manage'::"text", ( SELECT "loc"."company_id"
   FROM "public"."location" "loc"
  WHERE ("loc"."id" = "location_membership"."location_id")))));



CREATE POLICY "location_membership select (membership)" ON "public"."location_membership" FOR SELECT TO "authenticated" USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) OR ("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user"))));



CREATE POLICY "location_membership update (permission)" ON "public"."location_membership" FOR UPDATE TO "authenticated" USING (("private"."has_permission"('staff:manage'::"text", "location_id") OR "private"."has_permission_for_company"('staff:manage'::"text", ( SELECT "loc"."company_id"
   FROM "public"."location" "loc"
  WHERE ("loc"."id" = "location_membership"."location_id"))))) WITH CHECK (("private"."has_permission"('staff:manage'::"text", "location_id") OR "private"."has_permission_for_company"('staff:manage'::"text", ( SELECT "loc"."company_id"
   FROM "public"."location" "loc"
  WHERE ("loc"."id" = "location_membership"."location_id")))));



ALTER TABLE "public"."location_service" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "location_service delete (permission)" ON "public"."location_service" FOR DELETE TO "authenticated" USING ("private"."has_permission"('treatments:manage'::"text", "location_id"));



CREATE POLICY "location_service insert (permission)" ON "public"."location_service" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission"('treatments:manage'::"text", "location_id"));



CREATE POLICY "location_service select (membership)" ON "public"."location_service" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "location_service update (permission)" ON "public"."location_service" FOR UPDATE TO "authenticated" USING ("private"."has_permission"('treatments:manage'::"text", "location_id")) WITH CHECK ("private"."has_permission"('treatments:manage'::"text", "location_id"));



ALTER TABLE "public"."marketplace_category" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "marketplace_category select (active)" ON "public"."marketplace_category" FOR SELECT TO "anon", "authenticated" USING ("is_active");



ALTER TABLE "public"."marketplace_category_translation" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "marketplace_category_translation select (active)" ON "public"."marketplace_category_translation" FOR SELECT TO "anon", "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."marketplace_category" "c"
  WHERE (("c"."id" = "marketplace_category_translation"."marketplace_category_id") AND "c"."is_active"))));



ALTER TABLE "public"."marketplace_location_like" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "marketplace_location_like delete (own)" ON "public"."marketplace_location_like" FOR DELETE TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "marketplace_location_like insert (own listed)" ON "public"."marketplace_location_like" FOR INSERT TO "authenticated" WITH CHECK ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "marketplace_internal"."listed_location" "listed"
  WHERE ("listed"."id" = "marketplace_location_like"."location_id")))));



CREATE POLICY "marketplace_location_like select (own)" ON "public"."marketplace_location_like" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



ALTER TABLE "public"."marketplace_media" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "marketplace_media delete (owner)" ON "public"."marketplace_media" FOR DELETE TO "authenticated" USING ("private"."has_company_permission"('settings:manage'::"text", "company_id"));



CREATE POLICY "marketplace_media insert (owner)" ON "public"."marketplace_media" FOR INSERT TO "authenticated" WITH CHECK (("private"."has_company_permission"('settings:manage'::"text", "company_id") AND (EXISTS ( SELECT 1
   FROM "public"."location" "l"
  WHERE (("l"."id" = "marketplace_media"."location_id") AND ("l"."company_id" = "marketplace_media"."company_id"))))));



CREATE POLICY "marketplace_media select (listed)" ON "public"."marketplace_media" FOR SELECT TO "anon", "authenticated" USING ((EXISTS ( SELECT 1
   FROM "marketplace_internal"."listed_location" "listed"
  WHERE ("listed"."id" = "marketplace_media"."location_id"))));



CREATE POLICY "marketplace_media select (owner)" ON "public"."marketplace_media" FOR SELECT TO "authenticated" USING ("private"."has_company_permission"('settings:manage'::"text", "company_id"));



CREATE POLICY "marketplace_media update (owner)" ON "public"."marketplace_media" FOR UPDATE TO "authenticated" USING ("private"."has_company_permission"('settings:manage'::"text", "company_id")) WITH CHECK (("private"."has_company_permission"('settings:manage'::"text", "company_id") AND (EXISTS ( SELECT 1
   FROM "public"."location" "l"
  WHERE (("l"."id" = "marketplace_media"."location_id") AND ("l"."company_id" = "marketplace_media"."company_id"))))));



ALTER TABLE "public"."marketplace_search_location" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "marketplace_search_location select (public)" ON "public"."marketplace_search_location" FOR SELECT TO "anon", "authenticated" USING (true);



ALTER TABLE "public"."order" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "order delete (permission)" ON "public"."order" FOR DELETE TO "authenticated" USING ("private"."has_permission"('pos:manage'::"text", "location_id"));



CREATE POLICY "order insert (permission)" ON "public"."order" FOR INSERT TO "authenticated" WITH CHECK (("private"."has_permission"('pos:manage'::"text", "location_id") OR "private"."has_permission"('orders:manage'::"text", "location_id")));



CREATE POLICY "order select (membership)" ON "public"."order" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "order update (permission)" ON "public"."order" FOR UPDATE TO "authenticated" USING (("private"."has_permission"('pos:manage'::"text", "location_id") OR "private"."has_permission"('orders:manage'::"text", "location_id"))) WITH CHECK (("private"."has_permission"('pos:manage'::"text", "location_id") OR "private"."has_permission"('orders:manage'::"text", "location_id")));



ALTER TABLE "public"."order_item" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "order_item delete (permission)" ON "public"."order_item" FOR DELETE TO "authenticated" USING ("private"."has_permission"('pos:manage'::"text", "location_id"));



CREATE POLICY "order_item insert (permission)" ON "public"."order_item" FOR INSERT TO "authenticated" WITH CHECK (("private"."has_permission"('pos:manage'::"text", "location_id") OR "private"."has_permission"('orders:manage'::"text", "location_id")));



CREATE POLICY "order_item select (membership)" ON "public"."order_item" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "order_item update (permission)" ON "public"."order_item" FOR UPDATE TO "authenticated" USING (("private"."has_permission"('pos:manage'::"text", "location_id") OR "private"."has_permission"('orders:manage'::"text", "location_id"))) WITH CHECK (("private"."has_permission"('pos:manage'::"text", "location_id") OR "private"."has_permission"('orders:manage'::"text", "location_id")));



ALTER TABLE "public"."payment" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "payment delete (permission)" ON "public"."payment" FOR DELETE TO "authenticated" USING ("private"."has_permission"('pos:manage'::"text", "location_id"));



CREATE POLICY "payment insert (permission)" ON "public"."payment" FOR INSERT TO "authenticated" WITH CHECK (("private"."has_permission"('pos:manage'::"text", "location_id") OR "private"."has_permission"('orders:manage'::"text", "location_id")));



CREATE POLICY "payment select (membership)" ON "public"."payment" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "payment update (permission)" ON "public"."payment" FOR UPDATE TO "authenticated" USING (("private"."has_permission"('pos:manage'::"text", "location_id") OR "private"."has_permission"('orders:manage'::"text", "location_id"))) WITH CHECK (("private"."has_permission"('pos:manage'::"text", "location_id") OR "private"."has_permission"('orders:manage'::"text", "location_id")));



ALTER TABLE "public"."permission" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."product" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "product delete (permission)" ON "public"."product" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('products:manage'::"text", "company_id"));



CREATE POLICY "product insert (permission)" ON "public"."product" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('products:manage'::"text", "company_id"));



CREATE POLICY "product select (membership)" ON "public"."product" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "product update (permission)" ON "public"."product" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('products:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('products:manage'::"text", "company_id"));



ALTER TABLE "public"."product_category" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "product_category delete (permission)" ON "public"."product_category" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('products:manage'::"text", "company_id"));



CREATE POLICY "product_category insert (permission)" ON "public"."product_category" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('products:manage'::"text", "company_id"));



CREATE POLICY "product_category select (membership)" ON "public"."product_category" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "product_category update (permission)" ON "public"."product_category" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('products:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('products:manage'::"text", "company_id"));



ALTER TABLE "public"."product_line" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "product_line delete (permission)" ON "public"."product_line" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('products:manage'::"text", "company_id"));



CREATE POLICY "product_line insert (permission)" ON "public"."product_line" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('products:manage'::"text", "company_id"));



CREATE POLICY "product_line select (membership)" ON "public"."product_line" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "product_line update (permission)" ON "public"."product_line" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('products:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('products:manage'::"text", "company_id"));



ALTER TABLE "public"."rate_limit_counter" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."referral_code" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "referral_code delete (permission)" ON "public"."referral_code" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('clients:manage'::"text", "company_id"));



CREATE POLICY "referral_code insert (permission)" ON "public"."referral_code" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('clients:manage'::"text", "company_id"));



CREATE POLICY "referral_code select (membership)" ON "public"."referral_code" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "referral_code update (permission)" ON "public"."referral_code" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('clients:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('clients:manage'::"text", "company_id"));



ALTER TABLE "public"."referral_redemption" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "referral_redemption delete (permission)" ON "public"."referral_redemption" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('clients:manage'::"text", "company_id"));



CREATE POLICY "referral_redemption insert (permission)" ON "public"."referral_redemption" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('clients:manage'::"text", "company_id"));



CREATE POLICY "referral_redemption select (membership)" ON "public"."referral_redemption" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "referral_redemption update (permission)" ON "public"."referral_redemption" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('clients:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('clients:manage'::"text", "company_id"));



ALTER TABLE "public"."role" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."role_permission" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."service" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "service delete (permission)" ON "public"."service" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



CREATE POLICY "service insert (permission)" ON "public"."service" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



CREATE POLICY "service select (membership)" ON "public"."service" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "service update (permission)" ON "public"."service" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



ALTER TABLE "public"."service_translation" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "service_translation delete (treatments:manage)" ON "public"."service_translation" FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."service" "s"
  WHERE (("s"."id" = "service_translation"."service_id") AND "private"."has_permission_for_company"('treatments:manage'::"text", "s"."company_id")))));



CREATE POLICY "service_translation insert (treatments:manage)" ON "public"."service_translation" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."service" "s"
  WHERE (("s"."id" = "service_translation"."service_id") AND "private"."has_permission_for_company"('treatments:manage'::"text", "s"."company_id")))));



CREATE POLICY "service_translation select (membership)" ON "public"."service_translation" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."service" "s"
  WHERE (("s"."id" = "service_translation"."service_id") AND ("s"."company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))))));



CREATE POLICY "service_translation update (treatments:manage)" ON "public"."service_translation" FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."service" "s"
  WHERE (("s"."id" = "service_translation"."service_id") AND "private"."has_permission_for_company"('treatments:manage'::"text", "s"."company_id"))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."service" "s"
  WHERE (("s"."id" = "service_translation"."service_id") AND "private"."has_permission_for_company"('treatments:manage'::"text", "s"."company_id")))));



ALTER TABLE "public"."service_variant" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "service_variant delete (permission)" ON "public"."service_variant" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



CREATE POLICY "service_variant insert (permission)" ON "public"."service_variant" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



CREATE POLICY "service_variant select (membership)" ON "public"."service_variant" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "service_variant update (permission)" ON "public"."service_variant" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



ALTER TABLE "public"."service_variant_phase" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "service_variant_phase delete (permission)" ON "public"."service_variant_phase" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



CREATE POLICY "service_variant_phase insert (permission)" ON "public"."service_variant_phase" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



CREATE POLICY "service_variant_phase select (membership)" ON "public"."service_variant_phase" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "service_variant_phase update (permission)" ON "public"."service_variant_phase" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('treatments:manage'::"text", "company_id"));



ALTER TABLE "public"."service_variant_translation" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "service_variant_translation delete (treatments:manage)" ON "public"."service_variant_translation" FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM ("public"."service_variant" "v"
     JOIN "public"."service" "s" ON (("s"."id" = "v"."service_id")))
  WHERE (("v"."id" = "service_variant_translation"."service_variant_id") AND "private"."has_permission_for_company"('treatments:manage'::"text", "s"."company_id")))));



CREATE POLICY "service_variant_translation insert (treatments:manage)" ON "public"."service_variant_translation" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM ("public"."service_variant" "v"
     JOIN "public"."service" "s" ON (("s"."id" = "v"."service_id")))
  WHERE (("v"."id" = "service_variant_translation"."service_variant_id") AND "private"."has_permission_for_company"('treatments:manage'::"text", "s"."company_id")))));



CREATE POLICY "service_variant_translation select (membership)" ON "public"."service_variant_translation" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM ("public"."service_variant" "v"
     JOIN "public"."service" "s" ON (("s"."id" = "v"."service_id")))
  WHERE (("v"."id" = "service_variant_translation"."service_variant_id") AND ("s"."company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))))));



CREATE POLICY "service_variant_translation update (treatments:manage)" ON "public"."service_variant_translation" FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM ("public"."service_variant" "v"
     JOIN "public"."service" "s" ON (("s"."id" = "v"."service_id")))
  WHERE (("v"."id" = "service_variant_translation"."service_variant_id") AND "private"."has_permission_for_company"('treatments:manage'::"text", "s"."company_id"))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM ("public"."service_variant" "v"
     JOIN "public"."service" "s" ON (("s"."id" = "v"."service_id")))
  WHERE (("v"."id" = "service_variant_translation"."service_variant_id") AND "private"."has_permission_for_company"('treatments:manage'::"text", "s"."company_id")))));



ALTER TABLE "public"."staff" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "staff delete (permission)" ON "public"."staff" FOR DELETE TO "authenticated" USING ("private"."has_permission_for_company"('staff:manage'::"text", "company_id"));



CREATE POLICY "staff insert (permission)" ON "public"."staff" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission_for_company"('staff:manage'::"text", "company_id"));



CREATE POLICY "staff select (membership)" ON "public"."staff" FOR SELECT TO "authenticated" USING ((("company_id" IS NOT NULL) AND ("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user"))));



CREATE POLICY "staff update (permission)" ON "public"."staff" FOR UPDATE TO "authenticated" USING ("private"."has_permission_for_company"('staff:manage'::"text", "company_id")) WITH CHECK ("private"."has_permission_for_company"('staff:manage'::"text", "company_id"));



ALTER TABLE "public"."staff_schedule_exception" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "staff_schedule_exception delete (permission)" ON "public"."staff_schedule_exception" FOR DELETE TO "authenticated" USING ("private"."has_permission"('staff:manage'::"text", "location_id"));



CREATE POLICY "staff_schedule_exception insert (permission)" ON "public"."staff_schedule_exception" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission"('staff:manage'::"text", "location_id"));



CREATE POLICY "staff_schedule_exception select (membership)" ON "public"."staff_schedule_exception" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "staff_schedule_exception update (permission)" ON "public"."staff_schedule_exception" FOR UPDATE TO "authenticated" USING ("private"."has_permission"('staff:manage'::"text", "location_id")) WITH CHECK ("private"."has_permission"('staff:manage'::"text", "location_id"));



ALTER TABLE "public"."staff_schedule_rule" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "staff_schedule_rule delete (permission)" ON "public"."staff_schedule_rule" FOR DELETE TO "authenticated" USING ("private"."has_permission"('staff:manage'::"text", "location_id"));



CREATE POLICY "staff_schedule_rule insert (permission)" ON "public"."staff_schedule_rule" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission"('staff:manage'::"text", "location_id"));



CREATE POLICY "staff_schedule_rule select (membership)" ON "public"."staff_schedule_rule" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "staff_schedule_rule update (permission)" ON "public"."staff_schedule_rule" FOR UPDATE TO "authenticated" USING ("private"."has_permission"('staff:manage'::"text", "location_id")) WITH CHECK ("private"."has_permission"('staff:manage'::"text", "location_id"));



ALTER TABLE "public"."staff_service" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "staff_service delete (permission)" ON "public"."staff_service" FOR DELETE TO "authenticated" USING ("private"."has_permission"('treatments:manage'::"text", "location_id"));



CREATE POLICY "staff_service insert (permission)" ON "public"."staff_service" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission"('treatments:manage'::"text", "location_id"));



CREATE POLICY "staff_service select (membership)" ON "public"."staff_service" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "staff_service update (permission)" ON "public"."staff_service" FOR UPDATE TO "authenticated" USING ("private"."has_permission"('treatments:manage'::"text", "location_id")) WITH CHECK ("private"."has_permission"('treatments:manage'::"text", "location_id"));



ALTER TABLE "public"."staff_service_variant" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "staff_service_variant delete (permission)" ON "public"."staff_service_variant" FOR DELETE TO "authenticated" USING ("private"."has_permission"('treatments:manage'::"text", "location_id"));



CREATE POLICY "staff_service_variant insert (permission)" ON "public"."staff_service_variant" FOR INSERT TO "authenticated" WITH CHECK ("private"."has_permission"('treatments:manage'::"text", "location_id"));



CREATE POLICY "staff_service_variant select (membership)" ON "public"."staff_service_variant" FOR SELECT TO "authenticated" USING (("location_id" IN ( SELECT "private"."location_ids_for_user"() AS "location_ids_for_user")));



CREATE POLICY "staff_service_variant update (permission)" ON "public"."staff_service_variant" FOR UPDATE TO "authenticated" USING ("private"."has_permission"('treatments:manage'::"text", "location_id")) WITH CHECK ("private"."has_permission"('treatments:manage'::"text", "location_id"));



ALTER TABLE "public"."stripe_event" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."subscriptions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "subscriptions select (membership)" ON "public"."subscriptions" FOR SELECT TO "authenticated" USING (("company_id" IN ( SELECT "private"."company_ids_for_user"() AS "company_ids_for_user")));





ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";









GRANT USAGE ON SCHEMA "marketplace_internal" TO "anon";
GRANT USAGE ON SCHEMA "marketplace_internal" TO "authenticated";
GRANT USAGE ON SCHEMA "marketplace_internal" TO "service_role";






GRANT USAGE ON SCHEMA "private" TO "authenticated";
GRANT USAGE ON SCHEMA "private" TO "service_role";



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";













































GRANT ALL ON FUNCTION "public"."box2d_in"("cstring") TO "postgres";
GRANT ALL ON FUNCTION "public"."box2d_in"("cstring") TO "anon";
GRANT ALL ON FUNCTION "public"."box2d_in"("cstring") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box2d_in"("cstring") TO "service_role";



GRANT ALL ON FUNCTION "public"."box2d_out"("public"."box2d") TO "postgres";
GRANT ALL ON FUNCTION "public"."box2d_out"("public"."box2d") TO "anon";
GRANT ALL ON FUNCTION "public"."box2d_out"("public"."box2d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box2d_out"("public"."box2d") TO "service_role";



GRANT ALL ON FUNCTION "public"."box2df_in"("cstring") TO "postgres";
GRANT ALL ON FUNCTION "public"."box2df_in"("cstring") TO "anon";
GRANT ALL ON FUNCTION "public"."box2df_in"("cstring") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box2df_in"("cstring") TO "service_role";



GRANT ALL ON FUNCTION "public"."box2df_out"("public"."box2df") TO "postgres";
GRANT ALL ON FUNCTION "public"."box2df_out"("public"."box2df") TO "anon";
GRANT ALL ON FUNCTION "public"."box2df_out"("public"."box2df") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box2df_out"("public"."box2df") TO "service_role";



GRANT ALL ON FUNCTION "public"."box3d_in"("cstring") TO "postgres";
GRANT ALL ON FUNCTION "public"."box3d_in"("cstring") TO "anon";
GRANT ALL ON FUNCTION "public"."box3d_in"("cstring") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box3d_in"("cstring") TO "service_role";



GRANT ALL ON FUNCTION "public"."box3d_out"("public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."box3d_out"("public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."box3d_out"("public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box3d_out"("public"."box3d") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_analyze"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_analyze"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_analyze"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_analyze"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_in"("cstring", "oid", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_in"("cstring", "oid", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."geography_in"("cstring", "oid", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_in"("cstring", "oid", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_out"("public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_out"("public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_out"("public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_out"("public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_recv"("internal", "oid", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_recv"("internal", "oid", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."geography_recv"("internal", "oid", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_recv"("internal", "oid", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_send"("public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_send"("public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_send"("public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_send"("public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_typmod_in"("cstring"[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_typmod_in"("cstring"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."geography_typmod_in"("cstring"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_typmod_in"("cstring"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_typmod_out"(integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_typmod_out"(integer) TO "anon";
GRANT ALL ON FUNCTION "public"."geography_typmod_out"(integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_typmod_out"(integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_analyze"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_analyze"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_analyze"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_analyze"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_in"("cstring") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_in"("cstring") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_in"("cstring") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_in"("cstring") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_out"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_out"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_out"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_out"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_recv"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_recv"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_recv"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_recv"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_send"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_send"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_send"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_send"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_typmod_in"("cstring"[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_typmod_in"("cstring"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_typmod_in"("cstring"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_typmod_in"("cstring"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_typmod_out"(integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_typmod_out"(integer) TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_typmod_out"(integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_typmod_out"(integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."gidx_in"("cstring") TO "postgres";
GRANT ALL ON FUNCTION "public"."gidx_in"("cstring") TO "anon";
GRANT ALL ON FUNCTION "public"."gidx_in"("cstring") TO "authenticated";
GRANT ALL ON FUNCTION "public"."gidx_in"("cstring") TO "service_role";



GRANT ALL ON FUNCTION "public"."gidx_out"("public"."gidx") TO "postgres";
GRANT ALL ON FUNCTION "public"."gidx_out"("public"."gidx") TO "anon";
GRANT ALL ON FUNCTION "public"."gidx_out"("public"."gidx") TO "authenticated";
GRANT ALL ON FUNCTION "public"."gidx_out"("public"."gidx") TO "service_role";



GRANT ALL ON FUNCTION "public"."spheroid_in"("cstring") TO "postgres";
GRANT ALL ON FUNCTION "public"."spheroid_in"("cstring") TO "anon";
GRANT ALL ON FUNCTION "public"."spheroid_in"("cstring") TO "authenticated";
GRANT ALL ON FUNCTION "public"."spheroid_in"("cstring") TO "service_role";



GRANT ALL ON FUNCTION "public"."spheroid_out"("public"."spheroid") TO "postgres";
GRANT ALL ON FUNCTION "public"."spheroid_out"("public"."spheroid") TO "anon";
GRANT ALL ON FUNCTION "public"."spheroid_out"("public"."spheroid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."spheroid_out"("public"."spheroid") TO "service_role";



GRANT ALL ON FUNCTION "public"."box3d"("public"."box2d") TO "postgres";
GRANT ALL ON FUNCTION "public"."box3d"("public"."box2d") TO "anon";
GRANT ALL ON FUNCTION "public"."box3d"("public"."box2d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box3d"("public"."box2d") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry"("public"."box2d") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry"("public"."box2d") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry"("public"."box2d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry"("public"."box2d") TO "service_role";



GRANT ALL ON FUNCTION "public"."box"("public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."box"("public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."box"("public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box"("public"."box3d") TO "service_role";



GRANT ALL ON FUNCTION "public"."box2d"("public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."box2d"("public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."box2d"("public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box2d"("public"."box3d") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry"("public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry"("public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry"("public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry"("public"."box3d") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."geography"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."bytea"("public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."bytea"("public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."bytea"("public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."bytea"("public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography"("public"."geography", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."geography"("public"."geography", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."geography"("public"."geography", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography"("public"."geography", integer, boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry"("public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry"("public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry"("public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry"("public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."box"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."box"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."box"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."box2d"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."box2d"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."box2d"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box2d"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."box3d"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."box3d"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."box3d"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box3d"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."bytea"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."bytea"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."bytea"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."bytea"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geography"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry"("public"."geometry", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry"("public"."geometry", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."geometry"("public"."geometry", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry"("public"."geometry", integer, boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."json"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."json"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."json"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."json"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."jsonb"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."jsonb"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."jsonb"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."jsonb"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."path"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."path"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."path"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."path"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."point"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."point"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."point"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."point"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."polygon"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."polygon"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."polygon"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."polygon"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."text"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."text"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."text"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."text"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry"("path") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry"("path") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry"("path") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry"("path") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry"("point") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry"("point") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry"("point") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry"("point") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry"("polygon") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry"("polygon") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry"("polygon") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry"("polygon") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry"("text") TO "service_role";



GRANT ALL ON FUNCTION "app_auth"."jwt_custom_claims"() TO "dashboard_user";



GRANT ALL ON FUNCTION "app_auth"."jwt_custom_claims"("uid" "uuid") TO "dashboard_user";





















































































































































































































































































































































































































































































































































































































































































































































































































REVOKE ALL ON FUNCTION "pgflow"."prune_data_older_than"("retention_interval" interval) FROM PUBLIC;












REVOKE ALL ON FUNCTION "private"."can_manage_locations"("p_company_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_manage_locations"("p_company_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "private"."can_manage_locations"("p_company_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "private"."client_ids_for_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."client_ids_for_user"() TO "authenticated";



REVOKE ALL ON FUNCTION "private"."company_ids_for_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."company_ids_for_user"() TO "authenticated";
GRANT ALL ON FUNCTION "private"."company_ids_for_user"() TO "service_role";



REVOKE ALL ON FUNCTION "private"."company_storage_write_allowed"("object_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."company_storage_write_allowed"("object_name" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "private"."create_location"("p_company_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."create_location"("p_company_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "private"."create_location"("p_company_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) TO "service_role";



REVOKE ALL ON FUNCTION "private"."enforce_location_product_rules"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."enforce_membership_role_scope"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."expire_booking_holds_for_staff"("p_staff_id" "uuid", "p_range_start" timestamp with time zone, "p_range_end" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."expire_booking_holds_for_staff"("p_staff_id" "uuid", "p_range_start" timestamp with time zone, "p_range_end" timestamp with time zone) TO "service_role";



REVOKE ALL ON FUNCTION "private"."has_company_permission"("perm" "text", "p_company_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."has_company_permission"("perm" "text", "p_company_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "private"."has_company_permission"("perm" "text", "p_company_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "private"."has_permission"("perm" "text", "p_location_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."has_permission"("perm" "text", "p_location_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "private"."has_permission"("perm" "text", "p_location_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "private"."has_permission_for_company"("perm" "text", "p_company_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."has_permission_for_company"("perm" "text", "p_company_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "private"."has_permission_for_company"("perm" "text", "p_company_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "private"."json_text"("p_value" "jsonb", "p_max" integer) FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."keep_in_setup_location_private"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."location_ids_for_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."location_ids_for_user"() TO "authenticated";
GRANT ALL ON FUNCTION "private"."location_ids_for_user"() TO "service_role";



REVOKE ALL ON FUNCTION "private"."reject_membership_while_company_in_setup"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."release_all_expired_deposit_holds"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."release_deposit_hold"("p_appointment_id" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."release_expired_deposit_holds_for_staff"("p_staff_id" "uuid", "p_range_start" timestamp with time zone, "p_range_end" timestamp with time zone) FROM PUBLIC;



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company_setup" TO "service_role";



REVOKE ALL ON FUNCTION "private"."salon_setup_payload"("p_setup" "public"."company_setup") FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."service_is_marketplace_visible"("p_service_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."service_is_marketplace_visible"("p_service_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "private"."service_is_marketplace_visible"("p_service_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "private"."setup_editor_allowed"("p_setup" "public"."company_setup") FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."sync_company_id_from_location"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."sync_company_setup_access"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."touch_company_payment_account_updated_at"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."touch_company_setup_updated_at"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."update_location"("p_location_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."update_location"("p_location_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "private"."update_location"("p_location_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."_postgis_deprecate"("oldname" "text", "newname" "text", "version" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."_postgis_deprecate"("oldname" "text", "newname" "text", "version" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."_postgis_deprecate"("oldname" "text", "newname" "text", "version" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_postgis_deprecate"("oldname" "text", "newname" "text", "version" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."_postgis_index_extent"("tbl" "regclass", "col" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."_postgis_index_extent"("tbl" "regclass", "col" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."_postgis_index_extent"("tbl" "regclass", "col" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_postgis_index_extent"("tbl" "regclass", "col" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."_postgis_join_selectivity"("regclass", "text", "regclass", "text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."_postgis_join_selectivity"("regclass", "text", "regclass", "text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."_postgis_join_selectivity"("regclass", "text", "regclass", "text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_postgis_join_selectivity"("regclass", "text", "regclass", "text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."_postgis_pgsql_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."_postgis_pgsql_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."_postgis_pgsql_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."_postgis_pgsql_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."_postgis_scripts_pgsql_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."_postgis_scripts_pgsql_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."_postgis_scripts_pgsql_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."_postgis_scripts_pgsql_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."_postgis_selectivity"("tbl" "regclass", "att_name" "text", "geom" "public"."geometry", "mode" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."_postgis_selectivity"("tbl" "regclass", "att_name" "text", "geom" "public"."geometry", "mode" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."_postgis_selectivity"("tbl" "regclass", "att_name" "text", "geom" "public"."geometry", "mode" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_postgis_selectivity"("tbl" "regclass", "att_name" "text", "geom" "public"."geometry", "mode" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."_postgis_stats"("tbl" "regclass", "att_name" "text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."_postgis_stats"("tbl" "regclass", "att_name" "text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."_postgis_stats"("tbl" "regclass", "att_name" "text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_postgis_stats"("tbl" "regclass", "att_name" "text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_3ddfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_3ddfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_3ddfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_3ddfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_3ddwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_3ddwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_3ddwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_3ddwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_3dintersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_3dintersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_3dintersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_3dintersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_asgml"(integer, "public"."geometry", integer, integer, "text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_asgml"(integer, "public"."geometry", integer, integer, "text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_asgml"(integer, "public"."geometry", integer, integer, "text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_asgml"(integer, "public"."geometry", integer, integer, "text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_asx3d"(integer, "public"."geometry", integer, integer, "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_asx3d"(integer, "public"."geometry", integer, integer, "text") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_asx3d"(integer, "public"."geometry", integer, integer, "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_asx3d"(integer, "public"."geometry", integer, integer, "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_bestsrid"("public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_bestsrid"("public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_bestsrid"("public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_bestsrid"("public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_bestsrid"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_bestsrid"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_bestsrid"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_bestsrid"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_containsproperly"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_containsproperly"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_containsproperly"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_containsproperly"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_coveredby"("geog1" "public"."geography", "geog2" "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_coveredby"("geog1" "public"."geography", "geog2" "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_coveredby"("geog1" "public"."geography", "geog2" "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_coveredby"("geog1" "public"."geography", "geog2" "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_coveredby"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_coveredby"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_coveredby"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_coveredby"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_covers"("geog1" "public"."geography", "geog2" "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_covers"("geog1" "public"."geography", "geog2" "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_covers"("geog1" "public"."geography", "geog2" "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_covers"("geog1" "public"."geography", "geog2" "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_covers"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_covers"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_covers"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_covers"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_crosses"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_crosses"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_crosses"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_crosses"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_dfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_dfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_dfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_dfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_distancetree"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_distancetree"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_distancetree"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_distancetree"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_distancetree"("public"."geography", "public"."geography", double precision, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_distancetree"("public"."geography", "public"."geography", double precision, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_distancetree"("public"."geography", "public"."geography", double precision, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_distancetree"("public"."geography", "public"."geography", double precision, boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography", boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography", boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography", boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography", boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography", double precision, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography", double precision, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography", double precision, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_distanceuncached"("public"."geography", "public"."geography", double precision, boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_dwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_dwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_dwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_dwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_dwithin"("geog1" "public"."geography", "geog2" "public"."geography", "tolerance" double precision, "use_spheroid" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_dwithin"("geog1" "public"."geography", "geog2" "public"."geography", "tolerance" double precision, "use_spheroid" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_dwithin"("geog1" "public"."geography", "geog2" "public"."geography", "tolerance" double precision, "use_spheroid" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_dwithin"("geog1" "public"."geography", "geog2" "public"."geography", "tolerance" double precision, "use_spheroid" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_dwithinuncached"("public"."geography", "public"."geography", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_dwithinuncached"("public"."geography", "public"."geography", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_dwithinuncached"("public"."geography", "public"."geography", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_dwithinuncached"("public"."geography", "public"."geography", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_dwithinuncached"("public"."geography", "public"."geography", double precision, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_dwithinuncached"("public"."geography", "public"."geography", double precision, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_dwithinuncached"("public"."geography", "public"."geography", double precision, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_dwithinuncached"("public"."geography", "public"."geography", double precision, boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_expand"("public"."geography", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_expand"("public"."geography", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_expand"("public"."geography", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_expand"("public"."geography", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_geomfromgml"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_geomfromgml"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_geomfromgml"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_geomfromgml"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_intersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_intersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_intersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_intersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_linecrossingdirection"("line1" "public"."geometry", "line2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_linecrossingdirection"("line1" "public"."geometry", "line2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_linecrossingdirection"("line1" "public"."geometry", "line2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_linecrossingdirection"("line1" "public"."geometry", "line2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_longestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_longestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_longestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_longestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_maxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_maxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_maxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_maxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_orderingequals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_orderingequals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_orderingequals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_orderingequals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_pointoutside"("public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_pointoutside"("public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_pointoutside"("public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_pointoutside"("public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_sortablehash"("geom" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_sortablehash"("geom" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_sortablehash"("geom" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_sortablehash"("geom" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_touches"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_touches"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_touches"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_touches"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_voronoi"("g1" "public"."geometry", "clip" "public"."geometry", "tolerance" double precision, "return_polygons" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_voronoi"("g1" "public"."geometry", "clip" "public"."geometry", "tolerance" double precision, "return_polygons" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."_st_voronoi"("g1" "public"."geometry", "clip" "public"."geometry", "tolerance" double precision, "return_polygons" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_voronoi"("g1" "public"."geometry", "clip" "public"."geometry", "tolerance" double precision, "return_polygons" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."_st_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."_st_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."_st_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_st_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



REVOKE ALL ON FUNCTION "public"."account_workspaces"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."account_workspaces"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."account_workspaces"() TO "service_role";



GRANT ALL ON FUNCTION "public"."addauth"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."addauth"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."addauth"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."addauth"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("table_name" character varying, "column_name" character varying, "new_srid" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("table_name" character varying, "column_name" character varying, "new_srid" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("table_name" character varying, "column_name" character varying, "new_srid" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("table_name" character varying, "column_name" character varying, "new_srid" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid_in" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid_in" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid_in" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."addgeometrycolumn"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid_in" integer, "new_type" character varying, "new_dim" integer, "use_typmod" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."adjust_product_stock"("p_product_id" "uuid", "p_delta" numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."adjust_product_stock"("p_product_id" "uuid", "p_delta" numeric) TO "service_role";



GRANT ALL ON FUNCTION "public"."box3dtobox"("public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."box3dtobox"("public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."box3dtobox"("public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."box3dtobox"("public"."box3d") TO "service_role";



REVOKE ALL ON FUNCTION "public"."check_rate_limit"("p_key" "text", "p_limit" integer, "p_window_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."check_rate_limit"("p_key" "text", "p_limit" integer, "p_window_seconds" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."checkauth"("text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."checkauth"("text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."checkauth"("text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."checkauth"("text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."checkauth"("text", "text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."checkauth"("text", "text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."checkauth"("text", "text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."checkauth"("text", "text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."checkauthtrigger"() TO "postgres";
GRANT ALL ON FUNCTION "public"."checkauthtrigger"() TO "anon";
GRANT ALL ON FUNCTION "public"."checkauthtrigger"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."checkauthtrigger"() TO "service_role";



GRANT ALL ON FUNCTION "public"."contains_2d"("public"."box2df", "public"."box2df") TO "postgres";
GRANT ALL ON FUNCTION "public"."contains_2d"("public"."box2df", "public"."box2df") TO "anon";
GRANT ALL ON FUNCTION "public"."contains_2d"("public"."box2df", "public"."box2df") TO "authenticated";
GRANT ALL ON FUNCTION "public"."contains_2d"("public"."box2df", "public"."box2df") TO "service_role";



GRANT ALL ON FUNCTION "public"."contains_2d"("public"."box2df", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."contains_2d"("public"."box2df", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."contains_2d"("public"."box2df", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."contains_2d"("public"."box2df", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."contains_2d"("public"."geometry", "public"."box2df") TO "postgres";
GRANT ALL ON FUNCTION "public"."contains_2d"("public"."geometry", "public"."box2df") TO "anon";
GRANT ALL ON FUNCTION "public"."contains_2d"("public"."geometry", "public"."box2df") TO "authenticated";
GRANT ALL ON FUNCTION "public"."contains_2d"("public"."geometry", "public"."box2df") TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_appointment"("p_company_id" "uuid", "p_staff_id" "uuid", "p_client_id" "uuid", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb", "p_location_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_appointment"("p_company_id" "uuid", "p_staff_id" "uuid", "p_client_id" "uuid", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb", "p_location_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_appointment_staff"("p_company_id" "uuid", "p_staff_id" "uuid", "p_client_id" "uuid", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb", "p_staff_notes" "text", "p_email" "text", "p_first_name" "text", "p_last_name" "text", "p_phone" "text", "p_location_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_appointment_staff"("p_company_id" "uuid", "p_staff_id" "uuid", "p_client_id" "uuid", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb", "p_staff_notes" "text", "p_email" "text", "p_first_name" "text", "p_last_name" "text", "p_phone" "text", "p_location_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_appointment_with_referral"("p_company_id" "uuid", "p_staff_id" "uuid", "p_email" "text", "p_first_name" "text", "p_last_name" "text", "p_phone" "text", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb", "p_referral_code" "text", "p_location_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_appointment_with_referral"("p_company_id" "uuid", "p_staff_id" "uuid", "p_email" "text", "p_first_name" "text", "p_last_name" "text", "p_phone" "text", "p_price" numeric, "p_notes" "text", "p_duration_in_minutes" integer, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_actual_start" timestamp with time zone, "p_actual_end" timestamp with time zone, "p_image_path" "text", "p_segments" "jsonb", "p_referral_code" "text", "p_location_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_location"("p_company_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_location"("p_company_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_location"("p_company_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."disablelongtransactions"() TO "postgres";
GRANT ALL ON FUNCTION "public"."disablelongtransactions"() TO "anon";
GRANT ALL ON FUNCTION "public"."disablelongtransactions"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."disablelongtransactions"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."discard_salon_setup"("p_setup_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."discard_salon_setup"("p_setup_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."discard_salon_setup"("p_setup_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("table_name" character varying, "column_name" character varying) TO "postgres";
GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("table_name" character varying, "column_name" character varying) TO "anon";
GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("table_name" character varying, "column_name" character varying) TO "authenticated";
GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("table_name" character varying, "column_name" character varying) TO "service_role";



GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("schema_name" character varying, "table_name" character varying, "column_name" character varying) TO "postgres";
GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("schema_name" character varying, "table_name" character varying, "column_name" character varying) TO "anon";
GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("schema_name" character varying, "table_name" character varying, "column_name" character varying) TO "authenticated";
GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("schema_name" character varying, "table_name" character varying, "column_name" character varying) TO "service_role";



GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying) TO "postgres";
GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying) TO "anon";
GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying) TO "authenticated";
GRANT ALL ON FUNCTION "public"."dropgeometrycolumn"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying) TO "service_role";



GRANT ALL ON FUNCTION "public"."dropgeometrytable"("table_name" character varying) TO "postgres";
GRANT ALL ON FUNCTION "public"."dropgeometrytable"("table_name" character varying) TO "anon";
GRANT ALL ON FUNCTION "public"."dropgeometrytable"("table_name" character varying) TO "authenticated";
GRANT ALL ON FUNCTION "public"."dropgeometrytable"("table_name" character varying) TO "service_role";



GRANT ALL ON FUNCTION "public"."dropgeometrytable"("schema_name" character varying, "table_name" character varying) TO "postgres";
GRANT ALL ON FUNCTION "public"."dropgeometrytable"("schema_name" character varying, "table_name" character varying) TO "anon";
GRANT ALL ON FUNCTION "public"."dropgeometrytable"("schema_name" character varying, "table_name" character varying) TO "authenticated";
GRANT ALL ON FUNCTION "public"."dropgeometrytable"("schema_name" character varying, "table_name" character varying) TO "service_role";



GRANT ALL ON FUNCTION "public"."dropgeometrytable"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying) TO "postgres";
GRANT ALL ON FUNCTION "public"."dropgeometrytable"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying) TO "anon";
GRANT ALL ON FUNCTION "public"."dropgeometrytable"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying) TO "authenticated";
GRANT ALL ON FUNCTION "public"."dropgeometrytable"("catalog_name" character varying, "schema_name" character varying, "table_name" character varying) TO "service_role";



GRANT ALL ON FUNCTION "public"."enablelongtransactions"() TO "postgres";
GRANT ALL ON FUNCTION "public"."enablelongtransactions"() TO "anon";
GRANT ALL ON FUNCTION "public"."enablelongtransactions"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enablelongtransactions"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enqueue_appointment_confirmation"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enqueue_appointment_confirmation"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enqueue_appointment_update"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enqueue_appointment_update"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enqueue_order_item_created"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enqueue_order_item_created"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enqueue_order_item_deleted"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enqueue_order_item_deleted"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enqueue_order_item_updated"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enqueue_order_item_updated"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enqueue_payment_created"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enqueue_payment_created"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enqueue_payment_deleted"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enqueue_payment_deleted"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enqueue_payment_updated"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enqueue_payment_updated"() TO "service_role";



GRANT ALL ON FUNCTION "public"."equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."find_srid"(character varying, character varying, character varying) TO "postgres";
GRANT ALL ON FUNCTION "public"."find_srid"(character varying, character varying, character varying) TO "anon";
GRANT ALL ON FUNCTION "public"."find_srid"(character varying, character varying, character varying) TO "authenticated";
GRANT ALL ON FUNCTION "public"."find_srid"(character varying, character varying, character varying) TO "service_role";



GRANT ALL ON FUNCTION "public"."geog_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geog_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geog_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geog_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_cmp"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_cmp"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_cmp"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_cmp"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_distance_knn"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_distance_knn"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_distance_knn"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_distance_knn"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_eq"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_eq"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_eq"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_eq"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_ge"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_ge"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_ge"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_ge"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_gist_compress"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_gist_compress"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_gist_compress"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_gist_compress"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_gist_consistent"("internal", "public"."geography", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_gist_consistent"("internal", "public"."geography", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."geography_gist_consistent"("internal", "public"."geography", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_gist_consistent"("internal", "public"."geography", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_gist_decompress"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_gist_decompress"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_gist_decompress"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_gist_decompress"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_gist_distance"("internal", "public"."geography", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_gist_distance"("internal", "public"."geography", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."geography_gist_distance"("internal", "public"."geography", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_gist_distance"("internal", "public"."geography", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_gist_penalty"("internal", "internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_gist_penalty"("internal", "internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_gist_penalty"("internal", "internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_gist_penalty"("internal", "internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_gist_picksplit"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_gist_picksplit"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_gist_picksplit"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_gist_picksplit"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_gist_same"("public"."box2d", "public"."box2d", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_gist_same"("public"."box2d", "public"."box2d", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_gist_same"("public"."box2d", "public"."box2d", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_gist_same"("public"."box2d", "public"."box2d", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_gist_union"("bytea", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_gist_union"("bytea", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_gist_union"("bytea", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_gist_union"("bytea", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_gt"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_gt"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_gt"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_gt"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_le"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_le"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_le"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_le"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_lt"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_lt"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_lt"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_lt"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_overlaps"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_overlaps"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_overlaps"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_overlaps"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_spgist_choose_nd"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_spgist_choose_nd"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_spgist_choose_nd"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_spgist_choose_nd"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_spgist_compress_nd"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_spgist_compress_nd"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_spgist_compress_nd"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_spgist_compress_nd"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_spgist_config_nd"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_spgist_config_nd"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_spgist_config_nd"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_spgist_config_nd"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_spgist_inner_consistent_nd"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_spgist_inner_consistent_nd"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_spgist_inner_consistent_nd"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_spgist_inner_consistent_nd"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_spgist_leaf_consistent_nd"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_spgist_leaf_consistent_nd"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_spgist_leaf_consistent_nd"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_spgist_leaf_consistent_nd"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geography_spgist_picksplit_nd"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geography_spgist_picksplit_nd"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geography_spgist_picksplit_nd"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geography_spgist_picksplit_nd"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geom2d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geom2d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geom2d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geom2d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geom3d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geom3d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geom3d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geom3d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geom4d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geom4d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geom4d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geom4d_brin_inclusion_add_value"("internal", "internal", "internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_above"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_above"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_above"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_above"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_below"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_below"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_below"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_below"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_cmp"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_cmp"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_cmp"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_cmp"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_contained_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_contained_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_contained_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_contained_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_contains_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_contains_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_contains_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_contains_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_contains_nd"("public"."geometry", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_contains_nd"("public"."geometry", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_contains_nd"("public"."geometry", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_contains_nd"("public"."geometry", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_distance_box"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_distance_box"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_distance_box"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_distance_box"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_distance_centroid"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_distance_centroid"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_distance_centroid"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_distance_centroid"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_distance_centroid_nd"("public"."geometry", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_distance_centroid_nd"("public"."geometry", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_distance_centroid_nd"("public"."geometry", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_distance_centroid_nd"("public"."geometry", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_distance_cpa"("public"."geometry", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_distance_cpa"("public"."geometry", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_distance_cpa"("public"."geometry", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_distance_cpa"("public"."geometry", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_eq"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_eq"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_eq"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_eq"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_ge"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_ge"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_ge"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_ge"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_compress_2d"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_compress_2d"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_compress_2d"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_compress_2d"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_compress_nd"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_compress_nd"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_compress_nd"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_compress_nd"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_consistent_2d"("internal", "public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_consistent_2d"("internal", "public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_consistent_2d"("internal", "public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_consistent_2d"("internal", "public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_consistent_nd"("internal", "public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_consistent_nd"("internal", "public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_consistent_nd"("internal", "public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_consistent_nd"("internal", "public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_decompress_2d"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_decompress_2d"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_decompress_2d"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_decompress_2d"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_decompress_nd"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_decompress_nd"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_decompress_nd"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_decompress_nd"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_distance_2d"("internal", "public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_distance_2d"("internal", "public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_distance_2d"("internal", "public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_distance_2d"("internal", "public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_distance_nd"("internal", "public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_distance_nd"("internal", "public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_distance_nd"("internal", "public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_distance_nd"("internal", "public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_penalty_2d"("internal", "internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_penalty_2d"("internal", "internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_penalty_2d"("internal", "internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_penalty_2d"("internal", "internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_penalty_nd"("internal", "internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_penalty_nd"("internal", "internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_penalty_nd"("internal", "internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_penalty_nd"("internal", "internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_picksplit_2d"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_picksplit_2d"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_picksplit_2d"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_picksplit_2d"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_picksplit_nd"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_picksplit_nd"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_picksplit_nd"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_picksplit_nd"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_same_2d"("geom1" "public"."geometry", "geom2" "public"."geometry", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_same_2d"("geom1" "public"."geometry", "geom2" "public"."geometry", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_same_2d"("geom1" "public"."geometry", "geom2" "public"."geometry", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_same_2d"("geom1" "public"."geometry", "geom2" "public"."geometry", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_same_nd"("public"."geometry", "public"."geometry", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_same_nd"("public"."geometry", "public"."geometry", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_same_nd"("public"."geometry", "public"."geometry", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_same_nd"("public"."geometry", "public"."geometry", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_sortsupport_2d"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_sortsupport_2d"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_sortsupport_2d"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_sortsupport_2d"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_union_2d"("bytea", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_union_2d"("bytea", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_union_2d"("bytea", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_union_2d"("bytea", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gist_union_nd"("bytea", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gist_union_nd"("bytea", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gist_union_nd"("bytea", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gist_union_nd"("bytea", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_gt"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_gt"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_gt"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_gt"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_hash"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_hash"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_hash"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_hash"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_le"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_le"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_le"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_le"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_left"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_left"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_left"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_left"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_lt"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_lt"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_lt"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_lt"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_overabove"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_overabove"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_overabove"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_overabove"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_overbelow"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_overbelow"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_overbelow"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_overbelow"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_overlaps_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_overlaps_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_overlaps_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_overlaps_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_overlaps_nd"("public"."geometry", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_overlaps_nd"("public"."geometry", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_overlaps_nd"("public"."geometry", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_overlaps_nd"("public"."geometry", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_overleft"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_overleft"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_overleft"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_overleft"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_overright"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_overright"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_overright"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_overright"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_right"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_right"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_right"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_right"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_same"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_same"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_same"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_same"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_same_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_same_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_same_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_same_3d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_same_nd"("public"."geometry", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_same_nd"("public"."geometry", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_same_nd"("public"."geometry", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_same_nd"("public"."geometry", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_sortsupport"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_sortsupport"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_sortsupport"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_sortsupport"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_2d"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_2d"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_2d"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_2d"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_3d"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_3d"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_3d"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_3d"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_nd"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_nd"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_nd"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_choose_nd"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_2d"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_2d"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_2d"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_2d"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_3d"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_3d"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_3d"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_3d"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_nd"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_nd"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_nd"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_compress_nd"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_config_2d"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_config_2d"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_config_2d"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_config_2d"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_config_3d"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_config_3d"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_config_3d"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_config_3d"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_config_nd"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_config_nd"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_config_nd"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_config_nd"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_2d"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_2d"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_2d"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_2d"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_3d"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_3d"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_3d"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_3d"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_nd"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_nd"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_nd"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_inner_consistent_nd"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_2d"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_2d"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_2d"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_2d"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_3d"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_3d"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_3d"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_3d"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_nd"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_nd"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_nd"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_leaf_consistent_nd"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_2d"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_2d"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_2d"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_2d"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_3d"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_3d"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_3d"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_3d"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_nd"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_nd"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_nd"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_spgist_picksplit_nd"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometry_within_nd"("public"."geometry", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometry_within_nd"("public"."geometry", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometry_within_nd"("public"."geometry", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometry_within_nd"("public"."geometry", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometrytype"("public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometrytype"("public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."geometrytype"("public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometrytype"("public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."geometrytype"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."geometrytype"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."geometrytype"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geometrytype"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."geomfromewkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."geomfromewkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."geomfromewkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geomfromewkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."geomfromewkt"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."geomfromewkt"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."geomfromewkt"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."geomfromewkt"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_proj4_from_srid"(integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."get_proj4_from_srid"(integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_proj4_from_srid"(integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_proj4_from_srid"(integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_salon_setup"("p_setup_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_salon_setup"("p_setup_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_salon_setup"("p_setup_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."gettransactionid"() TO "postgres";
GRANT ALL ON FUNCTION "public"."gettransactionid"() TO "anon";
GRANT ALL ON FUNCTION "public"."gettransactionid"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."gettransactionid"() TO "service_role";



GRANT ALL ON FUNCTION "public"."gserialized_gist_joinsel_2d"("internal", "oid", "internal", smallint) TO "postgres";
GRANT ALL ON FUNCTION "public"."gserialized_gist_joinsel_2d"("internal", "oid", "internal", smallint) TO "anon";
GRANT ALL ON FUNCTION "public"."gserialized_gist_joinsel_2d"("internal", "oid", "internal", smallint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."gserialized_gist_joinsel_2d"("internal", "oid", "internal", smallint) TO "service_role";



GRANT ALL ON FUNCTION "public"."gserialized_gist_joinsel_nd"("internal", "oid", "internal", smallint) TO "postgres";
GRANT ALL ON FUNCTION "public"."gserialized_gist_joinsel_nd"("internal", "oid", "internal", smallint) TO "anon";
GRANT ALL ON FUNCTION "public"."gserialized_gist_joinsel_nd"("internal", "oid", "internal", smallint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."gserialized_gist_joinsel_nd"("internal", "oid", "internal", smallint) TO "service_role";



GRANT ALL ON FUNCTION "public"."gserialized_gist_sel_2d"("internal", "oid", "internal", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."gserialized_gist_sel_2d"("internal", "oid", "internal", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."gserialized_gist_sel_2d"("internal", "oid", "internal", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."gserialized_gist_sel_2d"("internal", "oid", "internal", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."gserialized_gist_sel_nd"("internal", "oid", "internal", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."gserialized_gist_sel_nd"("internal", "oid", "internal", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."gserialized_gist_sel_nd"("internal", "oid", "internal", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."gserialized_gist_sel_nd"("internal", "oid", "internal", integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."has_company_permission"("perm" "text", "company_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."has_company_permission"("perm" "text", "company_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_company_permission"("perm" "text", "company_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."has_permission"("perm" "text", "location_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."has_permission"("perm" "text", "location_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_permission"("perm" "text", "location_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."has_permission_for_company"("perm" "text", "company_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."has_permission_for_company"("perm" "text", "company_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_permission_for_company"("perm" "text", "company_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."box2df", "public"."box2df") TO "postgres";
GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."box2df", "public"."box2df") TO "anon";
GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."box2df", "public"."box2df") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."box2df", "public"."box2df") TO "service_role";



GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."box2df", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."box2df", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."box2df", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."box2df", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."geometry", "public"."box2df") TO "postgres";
GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."geometry", "public"."box2df") TO "anon";
GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."geometry", "public"."box2df") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_contained_2d"("public"."geometry", "public"."box2df") TO "service_role";



GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", timestamp without time zone) TO "postgres";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", timestamp without time zone) TO "anon";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", timestamp without time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", timestamp without time zone) TO "service_role";



GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", "text", timestamp without time zone) TO "postgres";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", "text", timestamp without time zone) TO "anon";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", "text", timestamp without time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."lockrow"("text", "text", "text", "text", timestamp without time zone) TO "service_role";



GRANT ALL ON FUNCTION "public"."longtransactionsenabled"() TO "postgres";
GRANT ALL ON FUNCTION "public"."longtransactionsenabled"() TO "anon";
GRANT ALL ON FUNCTION "public"."longtransactionsenabled"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."longtransactionsenabled"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."marketplace_auth_email_status"("p_email" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."marketplace_auth_email_status"("p_email" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."marketplace_link_customer"("p_user_id" "uuid", "p_email" "text", "p_first_name" "text", "p_last_name" "text", "p_phone" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."marketplace_link_customer"("p_user_id" "uuid", "p_email" "text", "p_first_name" "text", "p_last_name" "text", "p_phone" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."marketplace_location"("p_slug" "text", "p_locale" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."marketplace_location"("p_slug" "text", "p_locale" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."marketplace_location"("p_slug" "text", "p_locale" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."marketplace_location"("p_slug" "text", "p_locale" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."marketplace_my_appointments"("p_limit" integer, "p_before" timestamp without time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."marketplace_my_appointments"("p_limit" integer, "p_before" timestamp without time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."marketplace_my_appointments"("p_limit" integer, "p_before" timestamp without time zone) TO "service_role";



REVOKE ALL ON FUNCTION "public"."marketplace_search"("p_q" "text", "p_category_ids" "uuid"[], "p_lat" double precision, "p_lng" double precision, "p_radius_km" double precision, "p_min_lng" double precision, "p_min_lat" double precision, "p_max_lng" double precision, "p_max_lat" double precision, "p_cursor_score" double precision, "p_cursor_location_id" "uuid", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."marketplace_search"("p_q" "text", "p_category_ids" "uuid"[], "p_lat" double precision, "p_lng" double precision, "p_radius_km" double precision, "p_min_lng" double precision, "p_min_lat" double precision, "p_max_lng" double precision, "p_max_lat" double precision, "p_cursor_score" double precision, "p_cursor_location_id" "uuid", "p_limit" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."marketplace_search"("p_q" "text", "p_category_ids" "uuid"[], "p_lat" double precision, "p_lng" double precision, "p_radius_km" double precision, "p_min_lng" double precision, "p_min_lat" double precision, "p_max_lng" double precision, "p_max_lat" double precision, "p_cursor_score" double precision, "p_cursor_location_id" "uuid", "p_limit" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."marketplace_search"("p_q" "text", "p_category_ids" "uuid"[], "p_lat" double precision, "p_lng" double precision, "p_radius_km" double precision, "p_min_lng" double precision, "p_min_lat" double precision, "p_max_lng" double precision, "p_max_lat" double precision, "p_cursor_score" double precision, "p_cursor_location_id" "uuid", "p_limit" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."my_company_ids"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."my_company_ids"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."my_company_ids"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."my_location_ids"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."my_location_ids"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."my_location_ids"() TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."location" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."location" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."location" TO "anon";



GRANT SELECT("company_id") ON TABLE "public"."location" TO "anon";



GRANT SELECT("name") ON TABLE "public"."location" TO "anon";



GRANT SELECT("slug") ON TABLE "public"."location" TO "anon";



GRANT SELECT("city") ON TABLE "public"."location" TO "anon";



GRANT SELECT("postal_code") ON TABLE "public"."location" TO "anon";



GRANT SELECT("street") ON TABLE "public"."location" TO "anon";



GRANT SELECT("timezone") ON TABLE "public"."location" TO "anon";



GRANT SELECT("is_primary") ON TABLE "public"."location" TO "anon";



GRANT SELECT("is_active") ON TABLE "public"."location" TO "anon";



REVOKE ALL ON FUNCTION "public"."my_locations"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."my_locations"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."my_locations"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."my_memberships"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."my_memberships"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."my_memberships"() TO "service_role";



GRANT ALL ON FUNCTION "public"."nearby_companies"("user_lat" double precision, "user_lon" double precision, "radius_m" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."nearby_companies"("user_lat" double precision, "user_lon" double precision, "radius_m" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."nearby_companies"("user_lat" double precision, "user_lon" double precision, "radius_m" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."nearby_companies_v2"("user_lat" double precision, "user_lon" double precision, "radius_m" double precision, "search_term" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."nearby_companies_v2"("user_lat" double precision, "user_lon" double precision, "radius_m" double precision, "search_term" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."nearby_companies_v2"("user_lat" double precision, "user_lon" double precision, "radius_m" double precision, "search_term" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."box2df", "public"."box2df") TO "postgres";
GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."box2df", "public"."box2df") TO "anon";
GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."box2df", "public"."box2df") TO "authenticated";
GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."box2df", "public"."box2df") TO "service_role";



GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."box2df", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."box2df", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."box2df", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."box2df", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."geometry", "public"."box2df") TO "postgres";
GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."geometry", "public"."box2df") TO "anon";
GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."geometry", "public"."box2df") TO "authenticated";
GRANT ALL ON FUNCTION "public"."overlaps_2d"("public"."geometry", "public"."box2df") TO "service_role";



GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."geography", "public"."gidx") TO "postgres";
GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."geography", "public"."gidx") TO "anon";
GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."geography", "public"."gidx") TO "authenticated";
GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."geography", "public"."gidx") TO "service_role";



GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."gidx", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."gidx", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."gidx", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."gidx", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."gidx", "public"."gidx") TO "postgres";
GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."gidx", "public"."gidx") TO "anon";
GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."gidx", "public"."gidx") TO "authenticated";
GRANT ALL ON FUNCTION "public"."overlaps_geog"("public"."gidx", "public"."gidx") TO "service_role";



GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."geometry", "public"."gidx") TO "postgres";
GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."geometry", "public"."gidx") TO "anon";
GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."geometry", "public"."gidx") TO "authenticated";
GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."geometry", "public"."gidx") TO "service_role";



GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."gidx", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."gidx", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."gidx", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."gidx", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."gidx", "public"."gidx") TO "postgres";
GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."gidx", "public"."gidx") TO "anon";
GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."gidx", "public"."gidx") TO "authenticated";
GRANT ALL ON FUNCTION "public"."overlaps_nd"("public"."gidx", "public"."gidx") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_finalfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_finalfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_finalfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_finalfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement", boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement", boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement", boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement", boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement", boolean, "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement", boolean, "text") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement", boolean, "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asflatgeobuf_transfn"("internal", "anyelement", boolean, "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_finalfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_finalfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_finalfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_finalfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_transfn"("internal", "anyelement") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_transfn"("internal", "anyelement") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_transfn"("internal", "anyelement") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_transfn"("internal", "anyelement") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_transfn"("internal", "anyelement", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_transfn"("internal", "anyelement", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_transfn"("internal", "anyelement", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asgeobuf_transfn"("internal", "anyelement", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asmvt_combinefn"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_combinefn"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_combinefn"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_combinefn"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asmvt_deserialfn"("bytea", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_deserialfn"("bytea", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_deserialfn"("bytea", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_deserialfn"("bytea", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asmvt_finalfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_finalfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_finalfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_finalfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asmvt_serialfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_serialfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_serialfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_serialfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer, "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer, "text") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer, "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer, "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer, "text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer, "text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer, "text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_asmvt_transfn"("internal", "anyelement", "text", integer, "text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry", double precision, integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry", double precision, integer) TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry", double precision, integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_accum_transfn"("internal", "public"."geometry", double precision, integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_clusterintersecting_finalfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_clusterintersecting_finalfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_clusterintersecting_finalfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_clusterintersecting_finalfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_clusterwithin_finalfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_clusterwithin_finalfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_clusterwithin_finalfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_clusterwithin_finalfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_collect_finalfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_collect_finalfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_collect_finalfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_collect_finalfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_makeline_finalfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_makeline_finalfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_makeline_finalfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_makeline_finalfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_polygonize_finalfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_polygonize_finalfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_polygonize_finalfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_polygonize_finalfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_combinefn"("internal", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_combinefn"("internal", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_combinefn"("internal", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_combinefn"("internal", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_deserialfn"("bytea", "internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_deserialfn"("bytea", "internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_deserialfn"("bytea", "internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_deserialfn"("bytea", "internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_finalfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_finalfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_finalfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_finalfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_serialfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_serialfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_serialfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_serialfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_transfn"("internal", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_transfn"("internal", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_transfn"("internal", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_transfn"("internal", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_transfn"("internal", "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_transfn"("internal", "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_transfn"("internal", "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."pgis_geometry_union_parallel_transfn"("internal", "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."populate_geometry_columns"("use_typmod" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."populate_geometry_columns"("use_typmod" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."populate_geometry_columns"("use_typmod" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."populate_geometry_columns"("use_typmod" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."populate_geometry_columns"("tbl_oid" "oid", "use_typmod" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."populate_geometry_columns"("tbl_oid" "oid", "use_typmod" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."populate_geometry_columns"("tbl_oid" "oid", "use_typmod" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."populate_geometry_columns"("tbl_oid" "oid", "use_typmod" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_addbbox"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_addbbox"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_addbbox"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_addbbox"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_cache_bbox"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_cache_bbox"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_cache_bbox"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_cache_bbox"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_constraint_dims"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_constraint_dims"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_constraint_dims"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_constraint_dims"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_constraint_srid"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_constraint_srid"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_constraint_srid"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_constraint_srid"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_constraint_type"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_constraint_type"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_constraint_type"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_constraint_type"("geomschema" "text", "geomtable" "text", "geomcolumn" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_dropbbox"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_dropbbox"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_dropbbox"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_dropbbox"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_extensions_upgrade"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_extensions_upgrade"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_extensions_upgrade"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_extensions_upgrade"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_full_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_full_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_full_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_full_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_geos_noop"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_geos_noop"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_geos_noop"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_geos_noop"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_geos_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_geos_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_geos_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_geos_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_getbbox"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_getbbox"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_getbbox"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_getbbox"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_hasbbox"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_hasbbox"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_hasbbox"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_hasbbox"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_index_supportfn"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_index_supportfn"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_index_supportfn"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_index_supportfn"("internal") TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_lib_build_date"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_lib_build_date"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_lib_build_date"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_lib_build_date"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_lib_revision"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_lib_revision"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_lib_revision"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_lib_revision"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_lib_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_lib_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_lib_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_lib_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_libjson_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_libjson_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_libjson_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_libjson_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_liblwgeom_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_liblwgeom_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_liblwgeom_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_liblwgeom_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_libprotobuf_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_libprotobuf_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_libprotobuf_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_libprotobuf_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_libxml_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_libxml_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_libxml_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_libxml_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_noop"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_noop"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_noop"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_noop"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_proj_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_proj_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_proj_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_proj_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_scripts_build_date"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_scripts_build_date"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_scripts_build_date"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_scripts_build_date"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_scripts_installed"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_scripts_installed"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_scripts_installed"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_scripts_installed"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_scripts_released"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_scripts_released"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_scripts_released"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_scripts_released"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_svn_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_svn_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_svn_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_svn_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_transform_geometry"("geom" "public"."geometry", "text", "text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_transform_geometry"("geom" "public"."geometry", "text", "text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_transform_geometry"("geom" "public"."geometry", "text", "text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_transform_geometry"("geom" "public"."geometry", "text", "text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_type_name"("geomname" character varying, "coord_dimension" integer, "use_new_name" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_type_name"("geomname" character varying, "coord_dimension" integer, "use_new_name" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_type_name"("geomname" character varying, "coord_dimension" integer, "use_new_name" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_type_name"("geomname" character varying, "coord_dimension" integer, "use_new_name" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_typmod_dims"(integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_typmod_dims"(integer) TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_typmod_dims"(integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_typmod_dims"(integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_typmod_srid"(integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_typmod_srid"(integer) TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_typmod_srid"(integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_typmod_srid"(integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_typmod_type"(integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_typmod_type"(integer) TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_typmod_type"(integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_typmod_type"(integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_version"() TO "service_role";



GRANT ALL ON FUNCTION "public"."postgis_wagyu_version"() TO "postgres";
GRANT ALL ON FUNCTION "public"."postgis_wagyu_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."postgis_wagyu_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."postgis_wagyu_version"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."save_salon_setup"("p_step" integer, "p_payload" "jsonb", "p_setup_id" "uuid", "p_idempotency_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."save_salon_setup"("p_step" integer, "p_payload" "jsonb", "p_setup_id" "uuid", "p_idempotency_key" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."save_salon_setup"("p_step" integer, "p_payload" "jsonb", "p_setup_id" "uuid", "p_idempotency_key" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."search_clients"("search_term" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."search_clients"("search_term" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."search_clients"("search_term" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."search_clients_by_company"("search_term" "text", "p_company_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."search_clients_by_company"("search_term" "text", "p_company_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."search_clients_by_company"("search_term" "text", "p_company_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."search_companies"("user_lat" double precision, "user_lon" double precision, "radius_m" double precision, "searchterm" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."search_companies"("user_lat" double precision, "user_lon" double precision, "radius_m" double precision, "searchterm" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."search_companies"("user_lat" double precision, "user_lon" double precision, "radius_m" double precision, "searchterm" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3dclosestpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3dclosestpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_3dclosestpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3dclosestpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3ddfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3ddfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_3ddfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3ddfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3ddistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3ddistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_3ddistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3ddistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3ddwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3ddwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_3ddwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3ddwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3dintersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3dintersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_3dintersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3dintersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3dlength"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3dlength"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_3dlength"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3dlength"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3dlineinterpolatepoint"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3dlineinterpolatepoint"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_3dlineinterpolatepoint"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3dlineinterpolatepoint"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3dlongestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3dlongestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_3dlongestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3dlongestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3dmakebox"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3dmakebox"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_3dmakebox"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3dmakebox"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3dmaxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3dmaxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_3dmaxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3dmaxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3dperimeter"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3dperimeter"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_3dperimeter"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3dperimeter"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_3dshortestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3dshortestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_3dshortestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3dshortestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_addmeasure"("public"."geometry", double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_addmeasure"("public"."geometry", double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_addmeasure"("public"."geometry", double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_addmeasure"("public"."geometry", double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_addpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_addpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_addpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_addpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_addpoint"("geom1" "public"."geometry", "geom2" "public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_addpoint"("geom1" "public"."geometry", "geom2" "public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_addpoint"("geom1" "public"."geometry", "geom2" "public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_addpoint"("geom1" "public"."geometry", "geom2" "public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_affine"("public"."geometry", double precision, double precision, double precision, double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_affine"("public"."geometry", double precision, double precision, double precision, double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_affine"("public"."geometry", double precision, double precision, double precision, double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_affine"("public"."geometry", double precision, double precision, double precision, double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_affine"("public"."geometry", double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_affine"("public"."geometry", double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_affine"("public"."geometry", double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_affine"("public"."geometry", double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_angle"("line1" "public"."geometry", "line2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_angle"("line1" "public"."geometry", "line2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_angle"("line1" "public"."geometry", "line2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_angle"("line1" "public"."geometry", "line2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_angle"("pt1" "public"."geometry", "pt2" "public"."geometry", "pt3" "public"."geometry", "pt4" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_angle"("pt1" "public"."geometry", "pt2" "public"."geometry", "pt3" "public"."geometry", "pt4" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_angle"("pt1" "public"."geometry", "pt2" "public"."geometry", "pt3" "public"."geometry", "pt4" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_angle"("pt1" "public"."geometry", "pt2" "public"."geometry", "pt3" "public"."geometry", "pt4" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_area"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_area"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_area"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_area"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_area"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_area"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_area"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_area"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_area"("geog" "public"."geography", "use_spheroid" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_area"("geog" "public"."geography", "use_spheroid" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_area"("geog" "public"."geography", "use_spheroid" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_area"("geog" "public"."geography", "use_spheroid" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_area2d"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_area2d"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_area2d"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_area2d"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geography", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geography", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geography", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geography", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geometry", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geometry", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geometry", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asbinary"("public"."geometry", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asencodedpolyline"("geom" "public"."geometry", "nprecision" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asencodedpolyline"("geom" "public"."geometry", "nprecision" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_asencodedpolyline"("geom" "public"."geometry", "nprecision" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asencodedpolyline"("geom" "public"."geometry", "nprecision" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asewkb"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asewkb"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asewkb"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asewkb"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asewkb"("public"."geometry", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asewkb"("public"."geometry", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asewkb"("public"."geometry", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asewkb"("public"."geometry", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asewkt"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asewkt"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asewkt"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asewkt"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geography", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geography", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geography", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geography", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asewkt"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asgeojson"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asgeojson"("geog" "public"."geography", "maxdecimaldigits" integer, "options" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("geog" "public"."geography", "maxdecimaldigits" integer, "options" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("geog" "public"."geography", "maxdecimaldigits" integer, "options" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("geog" "public"."geography", "maxdecimaldigits" integer, "options" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asgeojson"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asgeojson"("r" "record", "geom_column" "text", "maxdecimaldigits" integer, "pretty_bool" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("r" "record", "geom_column" "text", "maxdecimaldigits" integer, "pretty_bool" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("r" "record", "geom_column" "text", "maxdecimaldigits" integer, "pretty_bool" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asgeojson"("r" "record", "geom_column" "text", "maxdecimaldigits" integer, "pretty_bool" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asgml"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asgml"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asgml"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asgml"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asgml"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asgml"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_asgml"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asgml"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asgml"("geog" "public"."geography", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asgml"("geog" "public"."geography", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asgml"("geog" "public"."geography", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asgml"("geog" "public"."geography", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asgml"("version" integer, "geog" "public"."geography", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asgml"("version" integer, "geog" "public"."geography", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asgml"("version" integer, "geog" "public"."geography", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asgml"("version" integer, "geog" "public"."geography", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asgml"("version" integer, "geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asgml"("version" integer, "geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asgml"("version" integer, "geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asgml"("version" integer, "geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer, "nprefix" "text", "id" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_ashexewkb"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_ashexewkb"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_ashexewkb"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_ashexewkb"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_ashexewkb"("public"."geometry", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_ashexewkb"("public"."geometry", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_ashexewkb"("public"."geometry", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_ashexewkb"("public"."geometry", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_askml"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_askml"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_askml"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_askml"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_askml"("geog" "public"."geography", "maxdecimaldigits" integer, "nprefix" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_askml"("geog" "public"."geography", "maxdecimaldigits" integer, "nprefix" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_askml"("geog" "public"."geography", "maxdecimaldigits" integer, "nprefix" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_askml"("geog" "public"."geography", "maxdecimaldigits" integer, "nprefix" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_askml"("geom" "public"."geometry", "maxdecimaldigits" integer, "nprefix" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_askml"("geom" "public"."geometry", "maxdecimaldigits" integer, "nprefix" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_askml"("geom" "public"."geometry", "maxdecimaldigits" integer, "nprefix" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_askml"("geom" "public"."geometry", "maxdecimaldigits" integer, "nprefix" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_aslatlontext"("geom" "public"."geometry", "tmpl" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_aslatlontext"("geom" "public"."geometry", "tmpl" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_aslatlontext"("geom" "public"."geometry", "tmpl" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_aslatlontext"("geom" "public"."geometry", "tmpl" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asmarc21"("geom" "public"."geometry", "format" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asmarc21"("geom" "public"."geometry", "format" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asmarc21"("geom" "public"."geometry", "format" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asmarc21"("geom" "public"."geometry", "format" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asmvtgeom"("geom" "public"."geometry", "bounds" "public"."box2d", "extent" integer, "buffer" integer, "clip_geom" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asmvtgeom"("geom" "public"."geometry", "bounds" "public"."box2d", "extent" integer, "buffer" integer, "clip_geom" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_asmvtgeom"("geom" "public"."geometry", "bounds" "public"."box2d", "extent" integer, "buffer" integer, "clip_geom" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asmvtgeom"("geom" "public"."geometry", "bounds" "public"."box2d", "extent" integer, "buffer" integer, "clip_geom" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_assvg"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_assvg"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_assvg"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_assvg"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_assvg"("geog" "public"."geography", "rel" integer, "maxdecimaldigits" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_assvg"("geog" "public"."geography", "rel" integer, "maxdecimaldigits" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_assvg"("geog" "public"."geography", "rel" integer, "maxdecimaldigits" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_assvg"("geog" "public"."geography", "rel" integer, "maxdecimaldigits" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_assvg"("geom" "public"."geometry", "rel" integer, "maxdecimaldigits" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_assvg"("geom" "public"."geometry", "rel" integer, "maxdecimaldigits" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_assvg"("geom" "public"."geometry", "rel" integer, "maxdecimaldigits" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_assvg"("geom" "public"."geometry", "rel" integer, "maxdecimaldigits" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_astext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_astext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_astext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_astext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_astext"("public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_astext"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_astext"("public"."geography", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geography", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geography", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geography", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_astext"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_astext"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_astwkb"("geom" "public"."geometry", "prec" integer, "prec_z" integer, "prec_m" integer, "with_sizes" boolean, "with_boxes" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_astwkb"("geom" "public"."geometry", "prec" integer, "prec_z" integer, "prec_m" integer, "with_sizes" boolean, "with_boxes" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_astwkb"("geom" "public"."geometry", "prec" integer, "prec_z" integer, "prec_m" integer, "with_sizes" boolean, "with_boxes" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_astwkb"("geom" "public"."geometry", "prec" integer, "prec_z" integer, "prec_m" integer, "with_sizes" boolean, "with_boxes" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_astwkb"("geom" "public"."geometry"[], "ids" bigint[], "prec" integer, "prec_z" integer, "prec_m" integer, "with_sizes" boolean, "with_boxes" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_astwkb"("geom" "public"."geometry"[], "ids" bigint[], "prec" integer, "prec_z" integer, "prec_m" integer, "with_sizes" boolean, "with_boxes" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_astwkb"("geom" "public"."geometry"[], "ids" bigint[], "prec" integer, "prec_z" integer, "prec_m" integer, "with_sizes" boolean, "with_boxes" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_astwkb"("geom" "public"."geometry"[], "ids" bigint[], "prec" integer, "prec_z" integer, "prec_m" integer, "with_sizes" boolean, "with_boxes" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asx3d"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asx3d"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_asx3d"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asx3d"("geom" "public"."geometry", "maxdecimaldigits" integer, "options" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_azimuth"("geog1" "public"."geography", "geog2" "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_azimuth"("geog1" "public"."geography", "geog2" "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."st_azimuth"("geog1" "public"."geography", "geog2" "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_azimuth"("geog1" "public"."geography", "geog2" "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_azimuth"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_azimuth"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_azimuth"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_azimuth"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_bdmpolyfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_bdmpolyfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_bdmpolyfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_bdmpolyfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_bdpolyfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_bdpolyfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_bdpolyfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_bdpolyfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_boundary"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_boundary"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_boundary"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_boundary"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_boundingdiagonal"("geom" "public"."geometry", "fits" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_boundingdiagonal"("geom" "public"."geometry", "fits" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_boundingdiagonal"("geom" "public"."geometry", "fits" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_boundingdiagonal"("geom" "public"."geometry", "fits" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_box2dfromgeohash"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_box2dfromgeohash"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_box2dfromgeohash"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_box2dfromgeohash"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision, integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision, integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision, integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision, integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision, "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision, "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision, "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_buffer"("text", double precision, "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision, integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision, integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision, integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision, integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision, "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision, "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision, "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_buffer"("public"."geography", double precision, "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_buffer"("geom" "public"."geometry", "radius" double precision, "quadsegs" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_buffer"("geom" "public"."geometry", "radius" double precision, "quadsegs" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_buffer"("geom" "public"."geometry", "radius" double precision, "quadsegs" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_buffer"("geom" "public"."geometry", "radius" double precision, "quadsegs" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_buffer"("geom" "public"."geometry", "radius" double precision, "options" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_buffer"("geom" "public"."geometry", "radius" double precision, "options" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_buffer"("geom" "public"."geometry", "radius" double precision, "options" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_buffer"("geom" "public"."geometry", "radius" double precision, "options" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_buildarea"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_buildarea"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_buildarea"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_buildarea"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_centroid"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_centroid"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_centroid"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_centroid"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_centroid"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_centroid"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_centroid"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_centroid"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_centroid"("public"."geography", "use_spheroid" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_centroid"("public"."geography", "use_spheroid" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_centroid"("public"."geography", "use_spheroid" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_centroid"("public"."geography", "use_spheroid" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_chaikinsmoothing"("public"."geometry", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_chaikinsmoothing"("public"."geometry", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_chaikinsmoothing"("public"."geometry", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_chaikinsmoothing"("public"."geometry", integer, boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_cleangeometry"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_cleangeometry"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_cleangeometry"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_cleangeometry"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_clipbybox2d"("geom" "public"."geometry", "box" "public"."box2d") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_clipbybox2d"("geom" "public"."geometry", "box" "public"."box2d") TO "anon";
GRANT ALL ON FUNCTION "public"."st_clipbybox2d"("geom" "public"."geometry", "box" "public"."box2d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_clipbybox2d"("geom" "public"."geometry", "box" "public"."box2d") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_closestpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_closestpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_closestpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_closestpoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_closestpointofapproach"("public"."geometry", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_closestpointofapproach"("public"."geometry", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_closestpointofapproach"("public"."geometry", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_closestpointofapproach"("public"."geometry", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_clusterdbscan"("public"."geometry", "eps" double precision, "minpoints" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_clusterdbscan"("public"."geometry", "eps" double precision, "minpoints" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_clusterdbscan"("public"."geometry", "eps" double precision, "minpoints" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_clusterdbscan"("public"."geometry", "eps" double precision, "minpoints" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_clusterintersecting"("public"."geometry"[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_clusterintersecting"("public"."geometry"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."st_clusterintersecting"("public"."geometry"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_clusterintersecting"("public"."geometry"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_clusterkmeans"("geom" "public"."geometry", "k" integer, "max_radius" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_clusterkmeans"("geom" "public"."geometry", "k" integer, "max_radius" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_clusterkmeans"("geom" "public"."geometry", "k" integer, "max_radius" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_clusterkmeans"("geom" "public"."geometry", "k" integer, "max_radius" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_clusterwithin"("public"."geometry"[], double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_clusterwithin"("public"."geometry"[], double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_clusterwithin"("public"."geometry"[], double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_clusterwithin"("public"."geometry"[], double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_collect"("public"."geometry"[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_collect"("public"."geometry"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."st_collect"("public"."geometry"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_collect"("public"."geometry"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_collect"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_collect"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_collect"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_collect"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_collectionextract"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_collectionextract"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_collectionextract"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_collectionextract"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_collectionextract"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_collectionextract"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_collectionextract"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_collectionextract"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_collectionhomogenize"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_collectionhomogenize"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_collectionhomogenize"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_collectionhomogenize"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box2d", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box2d", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box2d", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box2d", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box3d", "public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box3d", "public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box3d", "public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box3d", "public"."box3d") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box3d", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box3d", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box3d", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_combinebbox"("public"."box3d", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_concavehull"("param_geom" "public"."geometry", "param_pctconvex" double precision, "param_allow_holes" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_concavehull"("param_geom" "public"."geometry", "param_pctconvex" double precision, "param_allow_holes" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_concavehull"("param_geom" "public"."geometry", "param_pctconvex" double precision, "param_allow_holes" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_concavehull"("param_geom" "public"."geometry", "param_pctconvex" double precision, "param_allow_holes" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_contains"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_containsproperly"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_containsproperly"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_containsproperly"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_containsproperly"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_convexhull"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_convexhull"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_convexhull"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_convexhull"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_coorddim"("geometry" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_coorddim"("geometry" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_coorddim"("geometry" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_coorddim"("geometry" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_coveredby"("text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_coveredby"("text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_coveredby"("text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_coveredby"("text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_coveredby"("geog1" "public"."geography", "geog2" "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_coveredby"("geog1" "public"."geography", "geog2" "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."st_coveredby"("geog1" "public"."geography", "geog2" "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_coveredby"("geog1" "public"."geography", "geog2" "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_coveredby"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_coveredby"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_coveredby"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_coveredby"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_covers"("text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_covers"("text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_covers"("text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_covers"("text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_covers"("geog1" "public"."geography", "geog2" "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_covers"("geog1" "public"."geography", "geog2" "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."st_covers"("geog1" "public"."geography", "geog2" "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_covers"("geog1" "public"."geography", "geog2" "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_covers"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_covers"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_covers"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_covers"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_cpawithin"("public"."geometry", "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_cpawithin"("public"."geometry", "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_cpawithin"("public"."geometry", "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_cpawithin"("public"."geometry", "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_crosses"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_crosses"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_crosses"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_crosses"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_curvetoline"("geom" "public"."geometry", "tol" double precision, "toltype" integer, "flags" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_curvetoline"("geom" "public"."geometry", "tol" double precision, "toltype" integer, "flags" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_curvetoline"("geom" "public"."geometry", "tol" double precision, "toltype" integer, "flags" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_curvetoline"("geom" "public"."geometry", "tol" double precision, "toltype" integer, "flags" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_delaunaytriangles"("g1" "public"."geometry", "tolerance" double precision, "flags" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_delaunaytriangles"("g1" "public"."geometry", "tolerance" double precision, "flags" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_delaunaytriangles"("g1" "public"."geometry", "tolerance" double precision, "flags" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_delaunaytriangles"("g1" "public"."geometry", "tolerance" double precision, "flags" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_dfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_dfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_dfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_dfullywithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_difference"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_difference"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_difference"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_difference"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_dimension"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_dimension"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_dimension"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_dimension"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_disjoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_disjoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_disjoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_disjoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_distance"("text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_distance"("text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_distance"("text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_distance"("text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_distance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_distance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_distance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_distance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_distance"("geog1" "public"."geography", "geog2" "public"."geography", "use_spheroid" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_distance"("geog1" "public"."geography", "geog2" "public"."geography", "use_spheroid" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_distance"("geog1" "public"."geography", "geog2" "public"."geography", "use_spheroid" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_distance"("geog1" "public"."geography", "geog2" "public"."geography", "use_spheroid" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_distancecpa"("public"."geometry", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_distancecpa"("public"."geometry", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_distancecpa"("public"."geometry", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_distancecpa"("public"."geometry", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_distancesphere"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_distancesphere"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_distancesphere"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_distancesphere"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_distancesphere"("geom1" "public"."geometry", "geom2" "public"."geometry", "radius" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_distancesphere"("geom1" "public"."geometry", "geom2" "public"."geometry", "radius" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_distancesphere"("geom1" "public"."geometry", "geom2" "public"."geometry", "radius" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_distancesphere"("geom1" "public"."geometry", "geom2" "public"."geometry", "radius" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_distancespheroid"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_distancespheroid"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_distancespheroid"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_distancespheroid"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_distancespheroid"("geom1" "public"."geometry", "geom2" "public"."geometry", "public"."spheroid") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_distancespheroid"("geom1" "public"."geometry", "geom2" "public"."geometry", "public"."spheroid") TO "anon";
GRANT ALL ON FUNCTION "public"."st_distancespheroid"("geom1" "public"."geometry", "geom2" "public"."geometry", "public"."spheroid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_distancespheroid"("geom1" "public"."geometry", "geom2" "public"."geometry", "public"."spheroid") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_dump"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_dump"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_dump"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_dump"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_dumppoints"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_dumppoints"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_dumppoints"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_dumppoints"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_dumprings"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_dumprings"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_dumprings"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_dumprings"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_dumpsegments"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_dumpsegments"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_dumpsegments"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_dumpsegments"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_dwithin"("text", "text", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_dwithin"("text", "text", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_dwithin"("text", "text", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_dwithin"("text", "text", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_dwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_dwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_dwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_dwithin"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_dwithin"("geog1" "public"."geography", "geog2" "public"."geography", "tolerance" double precision, "use_spheroid" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_dwithin"("geog1" "public"."geography", "geog2" "public"."geography", "tolerance" double precision, "use_spheroid" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_dwithin"("geog1" "public"."geography", "geog2" "public"."geography", "tolerance" double precision, "use_spheroid" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_dwithin"("geog1" "public"."geography", "geog2" "public"."geography", "tolerance" double precision, "use_spheroid" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_endpoint"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_endpoint"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_endpoint"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_endpoint"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_envelope"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_envelope"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_envelope"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_envelope"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_equals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text", "text", boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text", "text", boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text", "text", boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_estimatedextent"("text", "text", "text", boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_expand"("public"."box2d", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_expand"("public"."box2d", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_expand"("public"."box2d", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_expand"("public"."box2d", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_expand"("public"."box3d", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_expand"("public"."box3d", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_expand"("public"."box3d", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_expand"("public"."box3d", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_expand"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_expand"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_expand"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_expand"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_expand"("box" "public"."box2d", "dx" double precision, "dy" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_expand"("box" "public"."box2d", "dx" double precision, "dy" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_expand"("box" "public"."box2d", "dx" double precision, "dy" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_expand"("box" "public"."box2d", "dx" double precision, "dy" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_expand"("box" "public"."box3d", "dx" double precision, "dy" double precision, "dz" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_expand"("box" "public"."box3d", "dx" double precision, "dy" double precision, "dz" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_expand"("box" "public"."box3d", "dx" double precision, "dy" double precision, "dz" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_expand"("box" "public"."box3d", "dx" double precision, "dy" double precision, "dz" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_expand"("geom" "public"."geometry", "dx" double precision, "dy" double precision, "dz" double precision, "dm" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_expand"("geom" "public"."geometry", "dx" double precision, "dy" double precision, "dz" double precision, "dm" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_expand"("geom" "public"."geometry", "dx" double precision, "dy" double precision, "dz" double precision, "dm" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_expand"("geom" "public"."geometry", "dx" double precision, "dy" double precision, "dz" double precision, "dm" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_exteriorring"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_exteriorring"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_exteriorring"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_exteriorring"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_filterbym"("public"."geometry", double precision, double precision, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_filterbym"("public"."geometry", double precision, double precision, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_filterbym"("public"."geometry", double precision, double precision, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_filterbym"("public"."geometry", double precision, double precision, boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_findextent"("text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_findextent"("text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_findextent"("text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_findextent"("text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_findextent"("text", "text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_findextent"("text", "text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_findextent"("text", "text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_findextent"("text", "text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_flipcoordinates"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_flipcoordinates"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_flipcoordinates"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_flipcoordinates"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_force2d"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_force2d"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_force2d"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_force2d"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_force3d"("geom" "public"."geometry", "zvalue" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_force3d"("geom" "public"."geometry", "zvalue" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_force3d"("geom" "public"."geometry", "zvalue" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_force3d"("geom" "public"."geometry", "zvalue" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_force3dm"("geom" "public"."geometry", "mvalue" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_force3dm"("geom" "public"."geometry", "mvalue" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_force3dm"("geom" "public"."geometry", "mvalue" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_force3dm"("geom" "public"."geometry", "mvalue" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_force3dz"("geom" "public"."geometry", "zvalue" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_force3dz"("geom" "public"."geometry", "zvalue" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_force3dz"("geom" "public"."geometry", "zvalue" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_force3dz"("geom" "public"."geometry", "zvalue" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_force4d"("geom" "public"."geometry", "zvalue" double precision, "mvalue" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_force4d"("geom" "public"."geometry", "zvalue" double precision, "mvalue" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_force4d"("geom" "public"."geometry", "zvalue" double precision, "mvalue" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_force4d"("geom" "public"."geometry", "zvalue" double precision, "mvalue" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_forcecollection"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_forcecollection"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_forcecollection"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_forcecollection"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_forcecurve"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_forcecurve"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_forcecurve"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_forcecurve"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_forcepolygonccw"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_forcepolygonccw"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_forcepolygonccw"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_forcepolygonccw"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_forcepolygoncw"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_forcepolygoncw"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_forcepolygoncw"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_forcepolygoncw"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_forcerhr"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_forcerhr"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_forcerhr"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_forcerhr"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_forcesfs"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_forcesfs"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_forcesfs"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_forcesfs"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_forcesfs"("public"."geometry", "version" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_forcesfs"("public"."geometry", "version" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_forcesfs"("public"."geometry", "version" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_forcesfs"("public"."geometry", "version" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_frechetdistance"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_frechetdistance"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_frechetdistance"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_frechetdistance"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_fromflatgeobuf"("anyelement", "bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_fromflatgeobuf"("anyelement", "bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_fromflatgeobuf"("anyelement", "bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_fromflatgeobuf"("anyelement", "bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_fromflatgeobuftotable"("text", "text", "bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_fromflatgeobuftotable"("text", "text", "bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_fromflatgeobuftotable"("text", "text", "bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_fromflatgeobuftotable"("text", "text", "bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_generatepoints"("area" "public"."geometry", "npoints" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_generatepoints"("area" "public"."geometry", "npoints" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_generatepoints"("area" "public"."geometry", "npoints" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_generatepoints"("area" "public"."geometry", "npoints" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_generatepoints"("area" "public"."geometry", "npoints" integer, "seed" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_generatepoints"("area" "public"."geometry", "npoints" integer, "seed" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_generatepoints"("area" "public"."geometry", "npoints" integer, "seed" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_generatepoints"("area" "public"."geometry", "npoints" integer, "seed" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geogfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geogfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geogfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geogfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geogfromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geogfromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geogfromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geogfromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geographyfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geographyfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geographyfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geographyfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geohash"("geog" "public"."geography", "maxchars" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geohash"("geog" "public"."geography", "maxchars" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geohash"("geog" "public"."geography", "maxchars" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geohash"("geog" "public"."geography", "maxchars" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geohash"("geom" "public"."geometry", "maxchars" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geohash"("geom" "public"."geometry", "maxchars" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geohash"("geom" "public"."geometry", "maxchars" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geohash"("geom" "public"."geometry", "maxchars" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomcollfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomcollfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomcollfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomcollfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomcollfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomcollfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomcollfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomcollfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomcollfromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomcollfromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomcollfromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomcollfromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomcollfromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomcollfromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomcollfromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomcollfromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geometricmedian"("g" "public"."geometry", "tolerance" double precision, "max_iter" integer, "fail_if_not_converged" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geometricmedian"("g" "public"."geometry", "tolerance" double precision, "max_iter" integer, "fail_if_not_converged" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geometricmedian"("g" "public"."geometry", "tolerance" double precision, "max_iter" integer, "fail_if_not_converged" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geometricmedian"("g" "public"."geometry", "tolerance" double precision, "max_iter" integer, "fail_if_not_converged" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geometryfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geometryfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geometryfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geometryfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geometryfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geometryfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geometryfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geometryfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geometryn"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geometryn"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geometryn"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geometryn"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geometrytype"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geometrytype"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geometrytype"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geometrytype"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromewkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromewkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromewkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromewkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromewkt"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromewkt"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromewkt"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromewkt"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromgeohash"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromgeohash"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromgeohash"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromgeohash"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"(json) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"(json) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"(json) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"(json) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"("jsonb") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"("jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"("jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"("jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromgeojson"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromgml"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromgml"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromgml"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromgml"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromgml"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromgml"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromgml"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromgml"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromkml"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromkml"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromkml"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromkml"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfrommarc21"("marc21xml" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfrommarc21"("marc21xml" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfrommarc21"("marc21xml" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfrommarc21"("marc21xml" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromtwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromtwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromtwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromtwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_geomfromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_geomfromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_geomfromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_geomfromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_gmltosql"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_gmltosql"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_gmltosql"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_gmltosql"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_gmltosql"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_gmltosql"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_gmltosql"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_gmltosql"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_hasarc"("geometry" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_hasarc"("geometry" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_hasarc"("geometry" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_hasarc"("geometry" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_hausdorffdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_hausdorffdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_hausdorffdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_hausdorffdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_hausdorffdistance"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_hausdorffdistance"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_hausdorffdistance"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_hausdorffdistance"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_hexagon"("size" double precision, "cell_i" integer, "cell_j" integer, "origin" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_hexagon"("size" double precision, "cell_i" integer, "cell_j" integer, "origin" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_hexagon"("size" double precision, "cell_i" integer, "cell_j" integer, "origin" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_hexagon"("size" double precision, "cell_i" integer, "cell_j" integer, "origin" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_hexagongrid"("size" double precision, "bounds" "public"."geometry", OUT "geom" "public"."geometry", OUT "i" integer, OUT "j" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_hexagongrid"("size" double precision, "bounds" "public"."geometry", OUT "geom" "public"."geometry", OUT "i" integer, OUT "j" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_hexagongrid"("size" double precision, "bounds" "public"."geometry", OUT "geom" "public"."geometry", OUT "i" integer, OUT "j" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_hexagongrid"("size" double precision, "bounds" "public"."geometry", OUT "geom" "public"."geometry", OUT "i" integer, OUT "j" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_interiorringn"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_interiorringn"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_interiorringn"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_interiorringn"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_interpolatepoint"("line" "public"."geometry", "point" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_interpolatepoint"("line" "public"."geometry", "point" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_interpolatepoint"("line" "public"."geometry", "point" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_interpolatepoint"("line" "public"."geometry", "point" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_intersection"("text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_intersection"("text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_intersection"("text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_intersection"("text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_intersection"("public"."geography", "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_intersection"("public"."geography", "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."st_intersection"("public"."geography", "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_intersection"("public"."geography", "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_intersection"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_intersection"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_intersection"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_intersection"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_intersects"("text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_intersects"("text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_intersects"("text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_intersects"("text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_intersects"("geog1" "public"."geography", "geog2" "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_intersects"("geog1" "public"."geography", "geog2" "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."st_intersects"("geog1" "public"."geography", "geog2" "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_intersects"("geog1" "public"."geography", "geog2" "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_intersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_intersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_intersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_intersects"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_isclosed"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_isclosed"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_isclosed"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_isclosed"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_iscollection"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_iscollection"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_iscollection"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_iscollection"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_isempty"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_isempty"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_isempty"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_isempty"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_ispolygonccw"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_ispolygonccw"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_ispolygonccw"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_ispolygonccw"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_ispolygoncw"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_ispolygoncw"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_ispolygoncw"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_ispolygoncw"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_isring"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_isring"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_isring"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_isring"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_issimple"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_issimple"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_issimple"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_issimple"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_isvalid"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_isvalid"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_isvalid"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_isvalid"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_isvalid"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_isvalid"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_isvalid"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_isvalid"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_isvaliddetail"("geom" "public"."geometry", "flags" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_isvaliddetail"("geom" "public"."geometry", "flags" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_isvaliddetail"("geom" "public"."geometry", "flags" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_isvaliddetail"("geom" "public"."geometry", "flags" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_isvalidreason"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_isvalidreason"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_isvalidreason"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_isvalidreason"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_isvalidreason"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_isvalidreason"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_isvalidreason"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_isvalidreason"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_isvalidtrajectory"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_isvalidtrajectory"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_isvalidtrajectory"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_isvalidtrajectory"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_length"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_length"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_length"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_length"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_length"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_length"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_length"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_length"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_length"("geog" "public"."geography", "use_spheroid" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_length"("geog" "public"."geography", "use_spheroid" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_length"("geog" "public"."geography", "use_spheroid" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_length"("geog" "public"."geography", "use_spheroid" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_length2d"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_length2d"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_length2d"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_length2d"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_length2dspheroid"("public"."geometry", "public"."spheroid") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_length2dspheroid"("public"."geometry", "public"."spheroid") TO "anon";
GRANT ALL ON FUNCTION "public"."st_length2dspheroid"("public"."geometry", "public"."spheroid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_length2dspheroid"("public"."geometry", "public"."spheroid") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_lengthspheroid"("public"."geometry", "public"."spheroid") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_lengthspheroid"("public"."geometry", "public"."spheroid") TO "anon";
GRANT ALL ON FUNCTION "public"."st_lengthspheroid"("public"."geometry", "public"."spheroid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_lengthspheroid"("public"."geometry", "public"."spheroid") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_letters"("letters" "text", "font" json) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_letters"("letters" "text", "font" json) TO "anon";
GRANT ALL ON FUNCTION "public"."st_letters"("letters" "text", "font" json) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_letters"("letters" "text", "font" json) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linecrossingdirection"("line1" "public"."geometry", "line2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linecrossingdirection"("line1" "public"."geometry", "line2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_linecrossingdirection"("line1" "public"."geometry", "line2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linecrossingdirection"("line1" "public"."geometry", "line2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linefromencodedpolyline"("txtin" "text", "nprecision" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linefromencodedpolyline"("txtin" "text", "nprecision" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_linefromencodedpolyline"("txtin" "text", "nprecision" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linefromencodedpolyline"("txtin" "text", "nprecision" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linefrommultipoint"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linefrommultipoint"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_linefrommultipoint"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linefrommultipoint"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linefromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linefromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_linefromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linefromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linefromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linefromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_linefromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linefromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linefromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linefromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_linefromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linefromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linefromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linefromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_linefromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linefromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_lineinterpolatepoint"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_lineinterpolatepoint"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_lineinterpolatepoint"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_lineinterpolatepoint"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_lineinterpolatepoints"("public"."geometry", double precision, "repeat" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_lineinterpolatepoints"("public"."geometry", double precision, "repeat" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_lineinterpolatepoints"("public"."geometry", double precision, "repeat" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_lineinterpolatepoints"("public"."geometry", double precision, "repeat" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linelocatepoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linelocatepoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_linelocatepoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linelocatepoint"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linemerge"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linemerge"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_linemerge"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linemerge"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linemerge"("public"."geometry", boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linemerge"("public"."geometry", boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_linemerge"("public"."geometry", boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linemerge"("public"."geometry", boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linestringfromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linestringfromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_linestringfromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linestringfromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linestringfromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linestringfromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_linestringfromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linestringfromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linesubstring"("public"."geometry", double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linesubstring"("public"."geometry", double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_linesubstring"("public"."geometry", double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linesubstring"("public"."geometry", double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_linetocurve"("geometry" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_linetocurve"("geometry" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_linetocurve"("geometry" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_linetocurve"("geometry" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_locatealong"("geometry" "public"."geometry", "measure" double precision, "leftrightoffset" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_locatealong"("geometry" "public"."geometry", "measure" double precision, "leftrightoffset" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_locatealong"("geometry" "public"."geometry", "measure" double precision, "leftrightoffset" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_locatealong"("geometry" "public"."geometry", "measure" double precision, "leftrightoffset" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_locatebetween"("geometry" "public"."geometry", "frommeasure" double precision, "tomeasure" double precision, "leftrightoffset" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_locatebetween"("geometry" "public"."geometry", "frommeasure" double precision, "tomeasure" double precision, "leftrightoffset" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_locatebetween"("geometry" "public"."geometry", "frommeasure" double precision, "tomeasure" double precision, "leftrightoffset" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_locatebetween"("geometry" "public"."geometry", "frommeasure" double precision, "tomeasure" double precision, "leftrightoffset" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_locatebetweenelevations"("geometry" "public"."geometry", "fromelevation" double precision, "toelevation" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_locatebetweenelevations"("geometry" "public"."geometry", "fromelevation" double precision, "toelevation" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_locatebetweenelevations"("geometry" "public"."geometry", "fromelevation" double precision, "toelevation" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_locatebetweenelevations"("geometry" "public"."geometry", "fromelevation" double precision, "toelevation" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_longestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_longestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_longestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_longestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_m"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_m"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_m"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_m"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makebox2d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makebox2d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_makebox2d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makebox2d"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makeenvelope"(double precision, double precision, double precision, double precision, integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makeenvelope"(double precision, double precision, double precision, double precision, integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_makeenvelope"(double precision, double precision, double precision, double precision, integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makeenvelope"(double precision, double precision, double precision, double precision, integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makeline"("public"."geometry"[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makeline"("public"."geometry"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."st_makeline"("public"."geometry"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makeline"("public"."geometry"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makeline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makeline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_makeline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makeline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makepoint"(double precision, double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makepointm"(double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makepointm"(double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_makepointm"(double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makepointm"(double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makepolygon"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makepolygon"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_makepolygon"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makepolygon"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makepolygon"("public"."geometry", "public"."geometry"[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makepolygon"("public"."geometry", "public"."geometry"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."st_makepolygon"("public"."geometry", "public"."geometry"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makepolygon"("public"."geometry", "public"."geometry"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makevalid"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makevalid"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_makevalid"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makevalid"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makevalid"("geom" "public"."geometry", "params" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makevalid"("geom" "public"."geometry", "params" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_makevalid"("geom" "public"."geometry", "params" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makevalid"("geom" "public"."geometry", "params" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_maxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_maxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_maxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_maxdistance"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_maximuminscribedcircle"("public"."geometry", OUT "center" "public"."geometry", OUT "nearest" "public"."geometry", OUT "radius" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_maximuminscribedcircle"("public"."geometry", OUT "center" "public"."geometry", OUT "nearest" "public"."geometry", OUT "radius" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_maximuminscribedcircle"("public"."geometry", OUT "center" "public"."geometry", OUT "nearest" "public"."geometry", OUT "radius" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_maximuminscribedcircle"("public"."geometry", OUT "center" "public"."geometry", OUT "nearest" "public"."geometry", OUT "radius" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_memsize"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_memsize"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_memsize"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_memsize"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_minimumboundingcircle"("inputgeom" "public"."geometry", "segs_per_quarter" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_minimumboundingcircle"("inputgeom" "public"."geometry", "segs_per_quarter" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_minimumboundingcircle"("inputgeom" "public"."geometry", "segs_per_quarter" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_minimumboundingcircle"("inputgeom" "public"."geometry", "segs_per_quarter" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_minimumboundingradius"("public"."geometry", OUT "center" "public"."geometry", OUT "radius" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_minimumboundingradius"("public"."geometry", OUT "center" "public"."geometry", OUT "radius" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_minimumboundingradius"("public"."geometry", OUT "center" "public"."geometry", OUT "radius" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_minimumboundingradius"("public"."geometry", OUT "center" "public"."geometry", OUT "radius" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_minimumclearance"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_minimumclearance"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_minimumclearance"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_minimumclearance"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_minimumclearanceline"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_minimumclearanceline"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_minimumclearanceline"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_minimumclearanceline"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mlinefromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mlinefromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_mlinefromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mlinefromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mlinefromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mlinefromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_mlinefromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mlinefromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mlinefromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mlinefromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_mlinefromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mlinefromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mlinefromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mlinefromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_mlinefromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mlinefromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mpointfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mpointfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_mpointfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mpointfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mpointfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mpointfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_mpointfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mpointfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mpointfromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mpointfromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_mpointfromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mpointfromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mpointfromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mpointfromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_mpointfromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mpointfromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mpolyfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mpolyfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_mpolyfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mpolyfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mpolyfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mpolyfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_mpolyfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mpolyfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mpolyfromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mpolyfromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_mpolyfromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mpolyfromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_mpolyfromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_mpolyfromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_mpolyfromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_mpolyfromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_multi"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_multi"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_multi"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_multi"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_multilinefromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_multilinefromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_multilinefromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_multilinefromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_multilinestringfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_multilinestringfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_multilinestringfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_multilinestringfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_multilinestringfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_multilinestringfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_multilinestringfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_multilinestringfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_multipointfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_multipointfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_multipointfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_multipointfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_multipointfromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_multipointfromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_multipointfromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_multipointfromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_multipointfromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_multipointfromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_multipointfromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_multipointfromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_multipolyfromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_multipolyfromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_multipolyfromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_multipolyfromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_multipolyfromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_multipolyfromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_multipolyfromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_multipolyfromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_multipolygonfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_multipolygonfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_multipolygonfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_multipolygonfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_multipolygonfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_multipolygonfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_multipolygonfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_multipolygonfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_ndims"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_ndims"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_ndims"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_ndims"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_node"("g" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_node"("g" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_node"("g" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_node"("g" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_normalize"("geom" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_normalize"("geom" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_normalize"("geom" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_normalize"("geom" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_npoints"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_npoints"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_npoints"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_npoints"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_nrings"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_nrings"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_nrings"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_nrings"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_numgeometries"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_numgeometries"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_numgeometries"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_numgeometries"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_numinteriorring"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_numinteriorring"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_numinteriorring"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_numinteriorring"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_numinteriorrings"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_numinteriorrings"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_numinteriorrings"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_numinteriorrings"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_numpatches"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_numpatches"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_numpatches"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_numpatches"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_numpoints"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_numpoints"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_numpoints"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_numpoints"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_offsetcurve"("line" "public"."geometry", "distance" double precision, "params" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_offsetcurve"("line" "public"."geometry", "distance" double precision, "params" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_offsetcurve"("line" "public"."geometry", "distance" double precision, "params" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_offsetcurve"("line" "public"."geometry", "distance" double precision, "params" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_orderingequals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_orderingequals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_orderingequals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_orderingequals"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_orientedenvelope"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_orientedenvelope"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_orientedenvelope"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_orientedenvelope"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_overlaps"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_patchn"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_patchn"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_patchn"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_patchn"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_perimeter"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_perimeter"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_perimeter"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_perimeter"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_perimeter"("geog" "public"."geography", "use_spheroid" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_perimeter"("geog" "public"."geography", "use_spheroid" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_perimeter"("geog" "public"."geography", "use_spheroid" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_perimeter"("geog" "public"."geography", "use_spheroid" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_perimeter2d"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_perimeter2d"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_perimeter2d"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_perimeter2d"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_point"(double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_point"(double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_point"(double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_point"(double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_point"(double precision, double precision, "srid" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_point"(double precision, double precision, "srid" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_point"(double precision, double precision, "srid" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_point"(double precision, double precision, "srid" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_pointfromgeohash"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_pointfromgeohash"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_pointfromgeohash"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_pointfromgeohash"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_pointfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_pointfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_pointfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_pointfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_pointfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_pointfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_pointfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_pointfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_pointfromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_pointfromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_pointfromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_pointfromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_pointfromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_pointfromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_pointfromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_pointfromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_pointinsidecircle"("public"."geometry", double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_pointinsidecircle"("public"."geometry", double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_pointinsidecircle"("public"."geometry", double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_pointinsidecircle"("public"."geometry", double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_pointm"("xcoordinate" double precision, "ycoordinate" double precision, "mcoordinate" double precision, "srid" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_pointm"("xcoordinate" double precision, "ycoordinate" double precision, "mcoordinate" double precision, "srid" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_pointm"("xcoordinate" double precision, "ycoordinate" double precision, "mcoordinate" double precision, "srid" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_pointm"("xcoordinate" double precision, "ycoordinate" double precision, "mcoordinate" double precision, "srid" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_pointn"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_pointn"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_pointn"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_pointn"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_pointonsurface"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_pointonsurface"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_pointonsurface"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_pointonsurface"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_points"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_points"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_points"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_points"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_pointz"("xcoordinate" double precision, "ycoordinate" double precision, "zcoordinate" double precision, "srid" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_pointz"("xcoordinate" double precision, "ycoordinate" double precision, "zcoordinate" double precision, "srid" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_pointz"("xcoordinate" double precision, "ycoordinate" double precision, "zcoordinate" double precision, "srid" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_pointz"("xcoordinate" double precision, "ycoordinate" double precision, "zcoordinate" double precision, "srid" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_pointzm"("xcoordinate" double precision, "ycoordinate" double precision, "zcoordinate" double precision, "mcoordinate" double precision, "srid" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_pointzm"("xcoordinate" double precision, "ycoordinate" double precision, "zcoordinate" double precision, "mcoordinate" double precision, "srid" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_pointzm"("xcoordinate" double precision, "ycoordinate" double precision, "zcoordinate" double precision, "mcoordinate" double precision, "srid" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_pointzm"("xcoordinate" double precision, "ycoordinate" double precision, "zcoordinate" double precision, "mcoordinate" double precision, "srid" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_polyfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_polyfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_polyfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_polyfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_polyfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_polyfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_polyfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_polyfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_polyfromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_polyfromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_polyfromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_polyfromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_polyfromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_polyfromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_polyfromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_polyfromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_polygon"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_polygon"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_polygon"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_polygon"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_polygonfromtext"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_polygonfromtext"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_polygonfromtext"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_polygonfromtext"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_polygonfromtext"("text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_polygonfromtext"("text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_polygonfromtext"("text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_polygonfromtext"("text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_polygonfromwkb"("bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_polygonfromwkb"("bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_polygonfromwkb"("bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_polygonfromwkb"("bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_polygonfromwkb"("bytea", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_polygonfromwkb"("bytea", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_polygonfromwkb"("bytea", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_polygonfromwkb"("bytea", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_polygonize"("public"."geometry"[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_polygonize"("public"."geometry"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."st_polygonize"("public"."geometry"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_polygonize"("public"."geometry"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_project"("geog" "public"."geography", "distance" double precision, "azimuth" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_project"("geog" "public"."geography", "distance" double precision, "azimuth" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_project"("geog" "public"."geography", "distance" double precision, "azimuth" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_project"("geog" "public"."geography", "distance" double precision, "azimuth" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_quantizecoordinates"("g" "public"."geometry", "prec_x" integer, "prec_y" integer, "prec_z" integer, "prec_m" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_quantizecoordinates"("g" "public"."geometry", "prec_x" integer, "prec_y" integer, "prec_z" integer, "prec_m" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_quantizecoordinates"("g" "public"."geometry", "prec_x" integer, "prec_y" integer, "prec_z" integer, "prec_m" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_quantizecoordinates"("g" "public"."geometry", "prec_x" integer, "prec_y" integer, "prec_z" integer, "prec_m" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_reduceprecision"("geom" "public"."geometry", "gridsize" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_reduceprecision"("geom" "public"."geometry", "gridsize" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_reduceprecision"("geom" "public"."geometry", "gridsize" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_reduceprecision"("geom" "public"."geometry", "gridsize" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_relate"("geom1" "public"."geometry", "geom2" "public"."geometry", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_relatematch"("text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_relatematch"("text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_relatematch"("text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_relatematch"("text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_removepoint"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_removepoint"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_removepoint"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_removepoint"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_removerepeatedpoints"("geom" "public"."geometry", "tolerance" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_removerepeatedpoints"("geom" "public"."geometry", "tolerance" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_removerepeatedpoints"("geom" "public"."geometry", "tolerance" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_removerepeatedpoints"("geom" "public"."geometry", "tolerance" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_reverse"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_reverse"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_reverse"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_reverse"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision, "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision, "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision, "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision, "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_rotate"("public"."geometry", double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_rotatex"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_rotatex"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_rotatex"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_rotatex"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_rotatey"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_rotatey"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_rotatey"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_rotatey"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_rotatez"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_rotatez"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_rotatez"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_rotatez"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", "public"."geometry", "origin" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", "public"."geometry", "origin" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", "public"."geometry", "origin" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", "public"."geometry", "origin" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_scale"("public"."geometry", double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_scroll"("public"."geometry", "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_scroll"("public"."geometry", "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_scroll"("public"."geometry", "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_scroll"("public"."geometry", "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_segmentize"("geog" "public"."geography", "max_segment_length" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_segmentize"("geog" "public"."geography", "max_segment_length" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_segmentize"("geog" "public"."geography", "max_segment_length" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_segmentize"("geog" "public"."geography", "max_segment_length" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_segmentize"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_segmentize"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_segmentize"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_segmentize"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_seteffectivearea"("public"."geometry", double precision, integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_seteffectivearea"("public"."geometry", double precision, integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_seteffectivearea"("public"."geometry", double precision, integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_seteffectivearea"("public"."geometry", double precision, integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_setpoint"("public"."geometry", integer, "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_setpoint"("public"."geometry", integer, "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_setpoint"("public"."geometry", integer, "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_setpoint"("public"."geometry", integer, "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_setsrid"("geog" "public"."geography", "srid" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_setsrid"("geog" "public"."geography", "srid" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_setsrid"("geog" "public"."geography", "srid" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_setsrid"("geog" "public"."geography", "srid" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_setsrid"("geom" "public"."geometry", "srid" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_setsrid"("geom" "public"."geometry", "srid" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_setsrid"("geom" "public"."geometry", "srid" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_setsrid"("geom" "public"."geometry", "srid" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_sharedpaths"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_sharedpaths"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_sharedpaths"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_sharedpaths"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_shiftlongitude"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_shiftlongitude"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_shiftlongitude"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_shiftlongitude"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_shortestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_shortestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_shortestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_shortestline"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_simplify"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_simplify"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_simplify"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_simplify"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_simplify"("public"."geometry", double precision, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_simplify"("public"."geometry", double precision, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_simplify"("public"."geometry", double precision, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_simplify"("public"."geometry", double precision, boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_simplifypolygonhull"("geom" "public"."geometry", "vertex_fraction" double precision, "is_outer" boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_simplifypolygonhull"("geom" "public"."geometry", "vertex_fraction" double precision, "is_outer" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_simplifypolygonhull"("geom" "public"."geometry", "vertex_fraction" double precision, "is_outer" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_simplifypolygonhull"("geom" "public"."geometry", "vertex_fraction" double precision, "is_outer" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_simplifypreservetopology"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_simplifypreservetopology"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_simplifypreservetopology"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_simplifypreservetopology"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_simplifyvw"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_simplifyvw"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_simplifyvw"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_simplifyvw"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_snap"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_snap"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_snap"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_snap"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision, double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision, double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision, double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("public"."geometry", double precision, double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_snaptogrid"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision, double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision, double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision, double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_snaptogrid"("geom1" "public"."geometry", "geom2" "public"."geometry", double precision, double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_split"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_split"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_split"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_split"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_square"("size" double precision, "cell_i" integer, "cell_j" integer, "origin" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_square"("size" double precision, "cell_i" integer, "cell_j" integer, "origin" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_square"("size" double precision, "cell_i" integer, "cell_j" integer, "origin" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_square"("size" double precision, "cell_i" integer, "cell_j" integer, "origin" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_squaregrid"("size" double precision, "bounds" "public"."geometry", OUT "geom" "public"."geometry", OUT "i" integer, OUT "j" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_squaregrid"("size" double precision, "bounds" "public"."geometry", OUT "geom" "public"."geometry", OUT "i" integer, OUT "j" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_squaregrid"("size" double precision, "bounds" "public"."geometry", OUT "geom" "public"."geometry", OUT "i" integer, OUT "j" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_squaregrid"("size" double precision, "bounds" "public"."geometry", OUT "geom" "public"."geometry", OUT "i" integer, OUT "j" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_srid"("geog" "public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_srid"("geog" "public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."st_srid"("geog" "public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_srid"("geog" "public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_srid"("geom" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_srid"("geom" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_srid"("geom" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_srid"("geom" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_startpoint"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_startpoint"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_startpoint"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_startpoint"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_subdivide"("geom" "public"."geometry", "maxvertices" integer, "gridsize" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_subdivide"("geom" "public"."geometry", "maxvertices" integer, "gridsize" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_subdivide"("geom" "public"."geometry", "maxvertices" integer, "gridsize" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_subdivide"("geom" "public"."geometry", "maxvertices" integer, "gridsize" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_summary"("public"."geography") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_summary"("public"."geography") TO "anon";
GRANT ALL ON FUNCTION "public"."st_summary"("public"."geography") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_summary"("public"."geography") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_summary"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_summary"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_summary"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_summary"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_swapordinates"("geom" "public"."geometry", "ords" "cstring") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_swapordinates"("geom" "public"."geometry", "ords" "cstring") TO "anon";
GRANT ALL ON FUNCTION "public"."st_swapordinates"("geom" "public"."geometry", "ords" "cstring") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_swapordinates"("geom" "public"."geometry", "ords" "cstring") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_symdifference"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_symdifference"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_symdifference"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_symdifference"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_symmetricdifference"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_symmetricdifference"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_symmetricdifference"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_symmetricdifference"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_tileenvelope"("zoom" integer, "x" integer, "y" integer, "bounds" "public"."geometry", "margin" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_tileenvelope"("zoom" integer, "x" integer, "y" integer, "bounds" "public"."geometry", "margin" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_tileenvelope"("zoom" integer, "x" integer, "y" integer, "bounds" "public"."geometry", "margin" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_tileenvelope"("zoom" integer, "x" integer, "y" integer, "bounds" "public"."geometry", "margin" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_touches"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_touches"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_touches"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_touches"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_transform"("public"."geometry", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_transform"("public"."geometry", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_transform"("public"."geometry", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_transform"("public"."geometry", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "to_proj" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "to_proj" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "to_proj" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "to_proj" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "from_proj" "text", "to_srid" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "from_proj" "text", "to_srid" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "from_proj" "text", "to_srid" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "from_proj" "text", "to_srid" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "from_proj" "text", "to_proj" "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "from_proj" "text", "to_proj" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "from_proj" "text", "to_proj" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_transform"("geom" "public"."geometry", "from_proj" "text", "to_proj" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_translate"("public"."geometry", double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_translate"("public"."geometry", double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_translate"("public"."geometry", double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_translate"("public"."geometry", double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_translate"("public"."geometry", double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_translate"("public"."geometry", double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_translate"("public"."geometry", double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_translate"("public"."geometry", double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_transscale"("public"."geometry", double precision, double precision, double precision, double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_transscale"("public"."geometry", double precision, double precision, double precision, double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_transscale"("public"."geometry", double precision, double precision, double precision, double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_transscale"("public"."geometry", double precision, double precision, double precision, double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_triangulatepolygon"("g1" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_triangulatepolygon"("g1" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_triangulatepolygon"("g1" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_triangulatepolygon"("g1" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_unaryunion"("public"."geometry", "gridsize" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_unaryunion"("public"."geometry", "gridsize" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_unaryunion"("public"."geometry", "gridsize" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_unaryunion"("public"."geometry", "gridsize" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry"[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_union"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_union"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_union"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_union"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_union"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_union"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_union"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_union"("geom1" "public"."geometry", "geom2" "public"."geometry", "gridsize" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_voronoilines"("g1" "public"."geometry", "tolerance" double precision, "extend_to" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_voronoilines"("g1" "public"."geometry", "tolerance" double precision, "extend_to" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_voronoilines"("g1" "public"."geometry", "tolerance" double precision, "extend_to" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_voronoilines"("g1" "public"."geometry", "tolerance" double precision, "extend_to" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_voronoipolygons"("g1" "public"."geometry", "tolerance" double precision, "extend_to" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_voronoipolygons"("g1" "public"."geometry", "tolerance" double precision, "extend_to" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_voronoipolygons"("g1" "public"."geometry", "tolerance" double precision, "extend_to" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_voronoipolygons"("g1" "public"."geometry", "tolerance" double precision, "extend_to" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_within"("geom1" "public"."geometry", "geom2" "public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_wkbtosql"("wkb" "bytea") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_wkbtosql"("wkb" "bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."st_wkbtosql"("wkb" "bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_wkbtosql"("wkb" "bytea") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_wkttosql"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_wkttosql"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_wkttosql"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_wkttosql"("text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_wrapx"("geom" "public"."geometry", "wrap" double precision, "move" double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_wrapx"("geom" "public"."geometry", "wrap" double precision, "move" double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_wrapx"("geom" "public"."geometry", "wrap" double precision, "move" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_wrapx"("geom" "public"."geometry", "wrap" double precision, "move" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_x"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_x"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_x"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_x"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_xmax"("public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_xmax"("public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."st_xmax"("public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_xmax"("public"."box3d") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_xmin"("public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_xmin"("public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."st_xmin"("public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_xmin"("public"."box3d") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_y"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_y"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_y"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_y"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_ymax"("public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_ymax"("public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."st_ymax"("public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_ymax"("public"."box3d") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_ymin"("public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_ymin"("public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."st_ymin"("public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_ymin"("public"."box3d") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_z"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_z"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_z"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_z"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_zmax"("public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_zmax"("public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."st_zmax"("public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_zmax"("public"."box3d") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_zmflag"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_zmflag"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_zmflag"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_zmflag"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_zmin"("public"."box3d") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_zmin"("public"."box3d") TO "anon";
GRANT ALL ON FUNCTION "public"."st_zmin"("public"."box3d") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_zmin"("public"."box3d") TO "service_role";



REVOKE ALL ON FUNCTION "public"."staff_day_schedule"("p_location_id" "uuid", "p_date" "date", "p_staff_id" "uuid", "p_include_canceled" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."staff_day_schedule"("p_location_id" "uuid", "p_date" "date", "p_staff_id" "uuid", "p_include_canceled" boolean) TO "authenticated";



GRANT ALL ON FUNCTION "public"."staff_is_on_schedule"("p_company_id" "uuid", "p_staff_id" "uuid", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_location_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."staff_is_on_schedule"("p_company_id" "uuid", "p_staff_id" "uuid", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_location_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."staff_is_on_schedule"("p_company_id" "uuid", "p_staff_id" "uuid", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_location_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."staff_reschedule_appointment"("p_appointment_id" "uuid", "p_start" timestamp without time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."staff_reschedule_appointment"("p_appointment_id" "uuid", "p_start" timestamp without time zone) TO "authenticated";



GRANT ALL ON FUNCTION "public"."unlockrows"("text") TO "postgres";
GRANT ALL ON FUNCTION "public"."unlockrows"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."unlockrows"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."unlockrows"("text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."update_location"("p_location_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_location"("p_location_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_location"("p_location_id" "uuid", "p_name" "text", "p_street" "text", "p_city" "text", "p_postal_code" "text", "p_state" "text", "p_country" "text", "p_email" "text", "p_image_url" "text", "p_timezone" "text", "p_slug" "text", "p_is_active" boolean, "p_is_listed" boolean, "p_lat" double precision, "p_lon" double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."updategeometrysrid"(character varying, character varying, integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."updategeometrysrid"(character varying, character varying, integer) TO "anon";
GRANT ALL ON FUNCTION "public"."updategeometrysrid"(character varying, character varying, integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."updategeometrysrid"(character varying, character varying, integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."updategeometrysrid"(character varying, character varying, character varying, integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."updategeometrysrid"(character varying, character varying, character varying, integer) TO "anon";
GRANT ALL ON FUNCTION "public"."updategeometrysrid"(character varying, character varying, character varying, integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."updategeometrysrid"(character varying, character varying, character varying, integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."updategeometrysrid"("catalogn_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid_in" integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."updategeometrysrid"("catalogn_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid_in" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."updategeometrysrid"("catalogn_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid_in" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."updategeometrysrid"("catalogn_name" character varying, "schema_name" character varying, "table_name" character varying, "column_name" character varying, "new_srid_in" integer) TO "service_role";












GRANT ALL ON FUNCTION "public"."st_3dextent"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_3dextent"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_3dextent"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_3dextent"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement", boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement", boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement", boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement", boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement", boolean, "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement", boolean, "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement", boolean, "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asflatgeobuf"("anyelement", boolean, "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asgeobuf"("anyelement") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asgeobuf"("anyelement") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asgeobuf"("anyelement") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asgeobuf"("anyelement") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asgeobuf"("anyelement", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asgeobuf"("anyelement", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asgeobuf"("anyelement", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asgeobuf"("anyelement", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer, "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer, "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer, "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer, "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer, "text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer, "text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer, "text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_asmvt"("anyelement", "text", integer, "text", "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_clusterintersecting"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_clusterintersecting"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_clusterintersecting"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_clusterintersecting"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_clusterwithin"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_clusterwithin"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_clusterwithin"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_clusterwithin"("public"."geometry", double precision) TO "service_role";



GRANT ALL ON FUNCTION "public"."st_collect"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_collect"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_collect"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_collect"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_extent"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_extent"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_extent"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_extent"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_makeline"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_makeline"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_makeline"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_makeline"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_memcollect"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_memcollect"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_memcollect"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_memcollect"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_memunion"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_memunion"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_memunion"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_memunion"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_polygonize"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_polygonize"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_polygonize"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_polygonize"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry") TO "postgres";
GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry") TO "anon";
GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry") TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry") TO "service_role";



GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry", double precision) TO "postgres";
GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry", double precision) TO "anon";
GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry", double precision) TO "authenticated";
GRANT ALL ON FUNCTION "public"."st_union"("public"."geometry", double precision) TO "service_role";












GRANT SELECT ON TABLE "marketplace_internal"."listed_location" TO "anon";
GRANT SELECT ON TABLE "marketplace_internal"."listed_location" TO "authenticated";
GRANT SELECT ON TABLE "marketplace_internal"."listed_location" TO "service_role";












GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."appointment" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."appointment" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."appointment" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."appointment_access_token" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."appointment_segment" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."appointment_segment" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."appointment_segment" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."appointment_segment_phase" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."appointment_segment_phase" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."appointment_segment_phase" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."booking_hold" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."booking_hold" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."booking_hold" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."client" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."client" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."client" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."client_location" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."client_location" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."client_location" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."client_notes" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."client_notes" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."client_notes" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company_integrations" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company_integrations" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company_integrations" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company_membership" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company_membership" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company_membership" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company_payment_account" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company_payment_account" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."company_payment_account" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."deposit_policy" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."deposit_policy" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."invitation" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("company_id") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("email") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("status") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("created_at") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("updated_at") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("location_id") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("role_id") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("invited_by") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("expires_at") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("accepted_at") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("email_sent_at") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("first_name") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("last_name") ON TABLE "public"."invitation" TO "authenticated";



GRANT SELECT("staff_id") ON TABLE "public"."invitation" TO "authenticated";



GRANT ALL ON TABLE "public"."location_marketplace_category" TO "anon";
GRANT ALL ON TABLE "public"."location_marketplace_category" TO "authenticated";
GRANT ALL ON TABLE "public"."location_marketplace_category" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."location_membership" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."location_membership" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."location_membership" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."location_service" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."location_service" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."location_service" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_category" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_category" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_category" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_category_translation" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_category_translation" TO "authenticated";
GRANT ALL ON TABLE "public"."marketplace_category_translation" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_location_like" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_location_like" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_location_like" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_media" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_media" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_media" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_search_location" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_search_location" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."marketplace_search_location" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."order" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."order" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."order" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."order_item" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."order_item" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."order_item" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."payment" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."payment" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."payment" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."permission" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."permission" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."permission" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."product" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."product" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."product" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."product_category" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."product_category" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."product_category" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."product_line" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."product_line" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."product_line" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."rate_limit_counter" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."referral_code" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."referral_code" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."referral_code" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."referral_redemption" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."referral_redemption" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."referral_redemption" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."role" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."role" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."role" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."role_permission" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."role_permission" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."role_permission" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_translation" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_translation" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_translation" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_variant" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_variant" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_variant" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_variant_phase" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_variant_phase" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_variant_phase" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_variant_translation" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_variant_translation" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."service_variant_translation" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_schedule_exception" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_schedule_exception" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_schedule_exception" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_schedule_rule" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_schedule_rule" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_schedule_rule" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_service" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_service" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_service" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_service_variant" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_service_variant" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."staff_service_variant" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."stripe_event" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."subscriptions" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."subscriptions" TO "authenticated";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE "public"."subscriptions" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLES TO "service_role";

-- ---------------------------------------------------------------------------
-- Data-level setup not covered by the schema dump.
-- ---------------------------------------------------------------------------

-- Storage buckets
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('company', 'company', true, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
  ('marketplace', 'marketplace', true, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/avif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Storage policies
drop policy if exists "company objects select (public)" on storage.objects;
create policy "company objects select (public)"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'company');

drop policy if exists "company objects insert (scoped)" on storage.objects;
create policy "company objects insert (scoped)"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'company' and private.company_storage_write_allowed(name));

drop policy if exists "company objects update (scoped)" on storage.objects;
create policy "company objects update (scoped)"
  on storage.objects for update to authenticated
  using (bucket_id = 'company' and private.company_storage_write_allowed(name))
  with check (bucket_id = 'company' and private.company_storage_write_allowed(name));

drop policy if exists "company objects delete (scoped)" on storage.objects;
create policy "company objects delete (scoped)"
  on storage.objects for delete to authenticated
  using (bucket_id = 'company' and private.company_storage_write_allowed(name));

drop policy if exists "marketplace objects select (public)" on storage.objects;
create policy "marketplace objects select (public)"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'marketplace');

drop policy if exists "marketplace objects insert (company prefix)" on storage.objects;
create policy "marketplace objects insert (company prefix)"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'marketplace'
    and private.has_company_permission('settings:manage',
      case
        when split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then split_part(name, '/', 1)::uuid
        else null::uuid
      end)
  );

drop policy if exists "marketplace objects update (company prefix)" on storage.objects;
create policy "marketplace objects update (company prefix)"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'marketplace'
    and private.has_company_permission('settings:manage',
      case
        when split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then split_part(name, '/', 1)::uuid
        else null::uuid
      end)
  )
  with check (
    bucket_id = 'marketplace'
    and private.has_company_permission('settings:manage',
      case
        when split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then split_part(name, '/', 1)::uuid
        else null::uuid
      end)
  );

drop policy if exists "marketplace objects delete (company prefix)" on storage.objects;
create policy "marketplace objects delete (company prefix)"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'marketplace'
    and private.has_company_permission('settings:manage',
      case
        when split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then split_part(name, '/', 1)::uuid
        else null::uuid
      end)
  );

-- pgflow flow definitions. On live the workers compile these on startup; the
-- enqueue_* triggers call pgflow.start_flow, which raises when a flow is
-- missing, so a fresh database needs them before any insert.
select pgflow.create_flow('appointment_created', 3, 5, 60);
select pgflow.add_step('appointment_created', 'sendEmails', max_attempts => 5, base_delay => 2);
select pgflow.create_flow('appointment_updated', 3, 5, 60);
select pgflow.add_step('appointment_updated', 'sendEmails', max_attempts => 5, base_delay => 2);
select pgflow.create_flow('order_item_created', 3, 5, 60);
select pgflow.add_step('order_item_created', 'syncStock', max_attempts => 1);
select pgflow.create_flow('order_item_updated', 3, 5, 60);
select pgflow.add_step('order_item_updated', 'syncStock', max_attempts => 1);
select pgflow.create_flow('order_item_deleted', 3, 5, 60);
select pgflow.add_step('order_item_deleted', 'syncStock', max_attempts => 1);
select pgflow.create_flow('payment_created', 3, 5, 60);
select pgflow.add_step('payment_created', 'syncPaymentState', max_attempts => 5, base_delay => 2);
select pgflow.create_flow('payment_updated', 3, 5, 60);
select pgflow.add_step('payment_updated', 'syncPaymentState', max_attempts => 5, base_delay => 2);
select pgflow.create_flow('payment_deleted', 3, 5, 60);
select pgflow.add_step('payment_deleted', 'syncPaymentState', max_attempts => 5, base_delay => 2);

-- Cron jobs
select cron.schedule(
  'marketplace-refresh-like-counts',
  '15 3 * * *',
  $cron$
  select net.http_post(
    url := 'https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/marketplace-refresh-like-counts',
    headers := '{"Content-Type":"application/json","Authorization":"Bearer __MARKETPLACE_WEBHOOK_SECRET__"}'::jsonb,
    body := '{"source":"cron"}'::jsonb,
    timeout_milliseconds := 15000
  );
  $cron$
);

select cron.schedule(
  'marketplace-drift-check',
  '45 3 * * *',
  $cron$
  select net.http_post(
    url := 'https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/marketplace-drift-check',
    headers := '{"Content-Type":"application/json","Authorization":"Bearer __MARKETPLACE_WEBHOOK_SECRET__"}'::jsonb,
    body := '{"source":"cron"}'::jsonb,
    timeout_milliseconds := 60000
  );
  $cron$
);

select cron.schedule(
  'appointment-notify-reminder-email',
  '0 * * * *',
  $cron$
  select net.http_post(
    url := 'https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/appointment-notify-reminder-email',
    headers := '{"Content-Type":"application/json","x-internal-secret":"__INTERNAL_WEBHOOK_SECRET__"}'::jsonb,
    body := '{"source":"cron"}'::jsonb,
    timeout_milliseconds := 30000
  );
  $cron$
);

select cron.schedule('pgflow_ensure_workers', '1 second', 'select pgflow.ensure_workers()');
select cron.schedule('pgflow_cleanup_logs', '0 * * * *', 'select pgflow.cleanup_ensure_workers_logs()');
select cron.schedule('pgflow_requeue_stalled_tasks', '15 seconds', 'select pgflow.requeue_stalled_tasks()');
select cron.schedule('pgflow_telemetry_report', '17 3 * * *', $cron$begin; set local statement_timeout = '5 s'; select pgflow_telemetry.report(); commit;$cron$);
select cron.schedule('pgflow-prune-weekly', '0 2 * * 0', 'select pgflow.prune_data_older_than(make_interval(days => 90))');

-- Privileges. The dump records grants but not privileges that were revoked
-- from Supabase's default ACL after creation, so these objects are reset to
-- the exact privileges they have on live.
revoke all on table public.appointment_access_token from anon, authenticated, service_role;
revoke all on table public.company_setup from anon, authenticated, service_role;
revoke all on table public.deposit_policy from anon, authenticated, service_role;
revoke all on table public.invitation from anon, authenticated, service_role;
revoke all on table public.location from anon, authenticated, service_role;
revoke all on table public.rate_limit_counter from anon, authenticated, service_role;
revoke all on table public.stripe_event from anon, authenticated, service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on table public.appointment_access_token to service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on table public.company_setup to service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on table public.deposit_policy to authenticated;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on table public.deposit_policy to service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on table public.invitation to service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on table public.location to authenticated;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on table public.location to service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on table public.rate_limit_counter to service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on table public.stripe_event to service_role;
grant SELECT (id, company_id, email, status, created_at, updated_at, location_id, role_id, invited_by, expires_at, accepted_at, email_sent_at, first_name, last_name, staff_id) on table public.invitation to authenticated;
grant SELECT (id, company_id, name, slug, city, postal_code, street, timezone, is_primary, is_active) on table public.location to anon;

revoke all on function public.account_workspaces() from public, anon, authenticated, service_role;
grant execute on function public.account_workspaces() to authenticated;
grant execute on function public.account_workspaces() to service_role;
revoke all on function public.adjust_product_stock(p_product_id uuid, p_delta numeric) from public, anon, authenticated, service_role;
grant execute on function public.adjust_product_stock(p_product_id uuid, p_delta numeric) to service_role;
revoke all on function public.check_rate_limit(p_key text, p_limit integer, p_window_seconds integer) from public, anon, authenticated, service_role;
grant execute on function public.check_rate_limit(p_key text, p_limit integer, p_window_seconds integer) to service_role;
revoke all on function public.create_appointment(p_company_id uuid, p_staff_id uuid, p_client_id uuid, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb, p_location_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.create_appointment(p_company_id uuid, p_staff_id uuid, p_client_id uuid, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb, p_location_id uuid) to service_role;
revoke all on function public.create_appointment_staff(p_company_id uuid, p_staff_id uuid, p_client_id uuid, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb, p_staff_notes text, p_email text, p_first_name text, p_last_name text, p_phone text, p_location_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.create_appointment_staff(p_company_id uuid, p_staff_id uuid, p_client_id uuid, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb, p_staff_notes text, p_email text, p_first_name text, p_last_name text, p_phone text, p_location_id uuid) to service_role;
revoke all on function public.create_appointment_with_referral(p_company_id uuid, p_staff_id uuid, p_email text, p_first_name text, p_last_name text, p_phone text, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb, p_referral_code text, p_location_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.create_appointment_with_referral(p_company_id uuid, p_staff_id uuid, p_email text, p_first_name text, p_last_name text, p_phone text, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb, p_referral_code text, p_location_id uuid) to service_role;
revoke all on function public.create_location(p_company_id uuid, p_name text, p_street text, p_city text, p_postal_code text, p_state text, p_country text, p_email text, p_image_url text, p_timezone text, p_slug text, p_is_active boolean, p_is_listed boolean, p_lat double precision, p_lon double precision) from public, anon, authenticated, service_role;
grant execute on function public.create_location(p_company_id uuid, p_name text, p_street text, p_city text, p_postal_code text, p_state text, p_country text, p_email text, p_image_url text, p_timezone text, p_slug text, p_is_active boolean, p_is_listed boolean, p_lat double precision, p_lon double precision) to authenticated;
grant execute on function public.create_location(p_company_id uuid, p_name text, p_street text, p_city text, p_postal_code text, p_state text, p_country text, p_email text, p_image_url text, p_timezone text, p_slug text, p_is_active boolean, p_is_listed boolean, p_lat double precision, p_lon double precision) to service_role;
revoke all on function public.discard_salon_setup(p_setup_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.discard_salon_setup(p_setup_id uuid) to authenticated;
grant execute on function public.discard_salon_setup(p_setup_id uuid) to service_role;
revoke all on function public.enqueue_appointment_confirmation() from public, anon, authenticated, service_role;
grant execute on function public.enqueue_appointment_confirmation() to service_role;
revoke all on function public.enqueue_appointment_update() from public, anon, authenticated, service_role;
grant execute on function public.enqueue_appointment_update() to service_role;
revoke all on function public.enqueue_order_item_created() from public, anon, authenticated, service_role;
grant execute on function public.enqueue_order_item_created() to service_role;
revoke all on function public.enqueue_order_item_deleted() from public, anon, authenticated, service_role;
grant execute on function public.enqueue_order_item_deleted() to service_role;
revoke all on function public.enqueue_order_item_updated() from public, anon, authenticated, service_role;
grant execute on function public.enqueue_order_item_updated() to service_role;
revoke all on function public.enqueue_payment_created() from public, anon, authenticated, service_role;
grant execute on function public.enqueue_payment_created() to service_role;
revoke all on function public.enqueue_payment_deleted() from public, anon, authenticated, service_role;
grant execute on function public.enqueue_payment_deleted() to service_role;
revoke all on function public.enqueue_payment_updated() from public, anon, authenticated, service_role;
grant execute on function public.enqueue_payment_updated() to service_role;
revoke all on function public.get_salon_setup(p_setup_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_salon_setup(p_setup_id uuid) to authenticated;
grant execute on function public.get_salon_setup(p_setup_id uuid) to service_role;
revoke all on function public.has_company_permission(perm text, company_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.has_company_permission(perm text, company_id uuid) to authenticated;
grant execute on function public.has_company_permission(perm text, company_id uuid) to service_role;
revoke all on function public.has_permission(perm text, location_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.has_permission(perm text, location_id uuid) to authenticated;
grant execute on function public.has_permission(perm text, location_id uuid) to service_role;
revoke all on function public.has_permission_for_company(perm text, company_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.has_permission_for_company(perm text, company_id uuid) to authenticated;
grant execute on function public.has_permission_for_company(perm text, company_id uuid) to service_role;
revoke all on function public.marketplace_auth_email_status(p_email text) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_auth_email_status(p_email text) to service_role;
revoke all on function public.marketplace_link_customer(p_user_id uuid, p_email text, p_first_name text, p_last_name text, p_phone text) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_link_customer(p_user_id uuid, p_email text, p_first_name text, p_last_name text, p_phone text) to service_role;
revoke all on function public.marketplace_my_appointments(p_limit integer, p_before timestamp without time zone) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_my_appointments(p_limit integer, p_before timestamp without time zone) to authenticated;
grant execute on function public.marketplace_my_appointments(p_limit integer, p_before timestamp without time zone) to service_role;
revoke all on function public.my_company_ids() from public, anon, authenticated, service_role;
grant execute on function public.my_company_ids() to authenticated;
grant execute on function public.my_company_ids() to service_role;
revoke all on function public.my_location_ids() from public, anon, authenticated, service_role;
grant execute on function public.my_location_ids() to authenticated;
grant execute on function public.my_location_ids() to service_role;
revoke all on function public.my_locations() from public, anon, authenticated, service_role;
grant execute on function public.my_locations() to authenticated;
grant execute on function public.my_locations() to service_role;
revoke all on function public.my_memberships() from public, anon, authenticated, service_role;
grant execute on function public.my_memberships() to authenticated;
grant execute on function public.my_memberships() to service_role;
revoke all on function public.save_salon_setup(p_step integer, p_payload jsonb, p_setup_id uuid, p_idempotency_key text) from public, anon, authenticated, service_role;
grant execute on function public.save_salon_setup(p_step integer, p_payload jsonb, p_setup_id uuid, p_idempotency_key text) to authenticated;
grant execute on function public.save_salon_setup(p_step integer, p_payload jsonb, p_setup_id uuid, p_idempotency_key text) to service_role;
revoke all on function public.search_clients(search_term text) from public, anon, authenticated, service_role;
grant execute on function public.search_clients(search_term text) to authenticated;
grant execute on function public.search_clients(search_term text) to service_role;
revoke all on function public.search_clients_by_company(search_term text, p_company_id uuid) from public, anon, authenticated, service_role;
grant execute on function public.search_clients_by_company(search_term text, p_company_id uuid) to authenticated;
grant execute on function public.search_clients_by_company(search_term text, p_company_id uuid) to service_role;
revoke all on function public.staff_day_schedule(p_location_id uuid, p_date date, p_staff_id uuid, p_include_canceled boolean) from public, anon, authenticated, service_role;
grant execute on function public.staff_day_schedule(p_location_id uuid, p_date date, p_staff_id uuid, p_include_canceled boolean) to authenticated;
revoke all on function public.staff_reschedule_appointment(p_appointment_id uuid, p_start timestamp without time zone) from public, anon, authenticated, service_role;
grant execute on function public.staff_reschedule_appointment(p_appointment_id uuid, p_start timestamp without time zone) to authenticated;
revoke all on function public.update_location(p_location_id uuid, p_name text, p_street text, p_city text, p_postal_code text, p_state text, p_country text, p_email text, p_image_url text, p_timezone text, p_slug text, p_is_active boolean, p_is_listed boolean, p_lat double precision, p_lon double precision) from public, anon, authenticated, service_role;
grant execute on function public.update_location(p_location_id uuid, p_name text, p_street text, p_city text, p_postal_code text, p_state text, p_country text, p_email text, p_image_url text, p_timezone text, p_slug text, p_is_active boolean, p_is_listed boolean, p_lat double precision, p_lon double precision) to authenticated;
grant execute on function public.update_location(p_location_id uuid, p_name text, p_street text, p_city text, p_postal_code text, p_state text, p_country text, p_email text, p_image_url text, p_timezone text, p_slug text, p_is_active boolean, p_is_listed boolean, p_lat double precision, p_lon double precision) to service_role;

-- MAINTAIN (new in Postgres 17) is in the default ACL of a fresh database but
-- not on live, which was upgraded from 15.
do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') and pg_get_userbyid(c.relowner) = 'postgres'
  loop
    execute format('revoke maintain on table public.%I from anon, authenticated, service_role', t.relname);
  end loop;
end
$$;
grant maintain on table public.location_marketplace_category to anon;
grant maintain on table public.location_marketplace_category to authenticated;
grant maintain on table public.location_marketplace_category to service_role;
grant maintain on table public.marketplace_category_translation to service_role;

-- Reference data the application and RLS rely on (system roles,
-- permissions, marketplace categories). Copied from live.
insert into public.permission
select * from json_populate_recordset(null::public.permission, '[{"key":"billing:manage"}, 
 {"key":"calendar:manage"}, 
 {"key":"clients:manage"}, 
 {"key":"dashboard:read"}, 
 {"key":"marketing:manage"}, 
 {"key":"orders:manage"}, 
 {"key":"pos:manage"}, 
 {"key":"products:manage"}, 
 {"key":"settings:manage"}, 
 {"key":"staff:manage"}, 
 {"key":"treatments:manage"}]'::json)
on conflict do nothing;

insert into public.role
select * from json_populate_recordset(null::public.role, '[{"id":"11504f8c-ab9e-4ca3-b46d-2b119f13c2ff","scope":"company","name":"admin","is_system":true,"company_id":null,"created_at":"2026-09-05T10:47:27.71851+00:00"}, 
 {"id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","scope":"company","name":"owner","is_system":true,"company_id":null,"created_at":"2026-09-05T10:47:27.71851+00:00"}, 
 {"id":"38dee5de-2e2c-4526-bda8-c8216cfe81ba","scope":"location","name":"freelancer","is_system":true,"company_id":null,"created_at":"2026-09-05T10:47:27.71851+00:00"}, 
 {"id":"27f54023-bd8b-4962-a681-21a2c6359619","scope":"location","name":"manager","is_system":true,"company_id":null,"created_at":"2026-09-05T10:47:27.71851+00:00"}, 
 {"id":"09ea05b0-3ec1-4481-a6b8-21bc4bfa2a44","scope":"location","name":"stylist","is_system":true,"company_id":null,"created_at":"2026-09-05T10:47:27.71851+00:00"}]'::json)
on conflict do nothing;

insert into public.role_permission
select * from json_populate_recordset(null::public.role_permission, '[{"role_id":"09ea05b0-3ec1-4481-a6b8-21bc4bfa2a44","permission_key":"calendar:manage"}, 
 {"role_id":"09ea05b0-3ec1-4481-a6b8-21bc4bfa2a44","permission_key":"clients:manage"}, 
 {"role_id":"09ea05b0-3ec1-4481-a6b8-21bc4bfa2a44","permission_key":"marketing:manage"}, 
 {"role_id":"09ea05b0-3ec1-4481-a6b8-21bc4bfa2a44","permission_key":"pos:manage"}, 
 {"role_id":"09ea05b0-3ec1-4481-a6b8-21bc4bfa2a44","permission_key":"products:manage"}, 
 {"role_id":"09ea05b0-3ec1-4481-a6b8-21bc4bfa2a44","permission_key":"staff:manage"}, 
 {"role_id":"09ea05b0-3ec1-4481-a6b8-21bc4bfa2a44","permission_key":"treatments:manage"}, 
 {"role_id":"11504f8c-ab9e-4ca3-b46d-2b119f13c2ff","permission_key":"calendar:manage"}, 
 {"role_id":"11504f8c-ab9e-4ca3-b46d-2b119f13c2ff","permission_key":"clients:manage"}, 
 {"role_id":"11504f8c-ab9e-4ca3-b46d-2b119f13c2ff","permission_key":"dashboard:read"}, 
 {"role_id":"11504f8c-ab9e-4ca3-b46d-2b119f13c2ff","permission_key":"marketing:manage"}, 
 {"role_id":"11504f8c-ab9e-4ca3-b46d-2b119f13c2ff","permission_key":"orders:manage"}, 
 {"role_id":"11504f8c-ab9e-4ca3-b46d-2b119f13c2ff","permission_key":"pos:manage"}, 
 {"role_id":"11504f8c-ab9e-4ca3-b46d-2b119f13c2ff","permission_key":"products:manage"}, 
 {"role_id":"11504f8c-ab9e-4ca3-b46d-2b119f13c2ff","permission_key":"settings:manage"}, 
 {"role_id":"11504f8c-ab9e-4ca3-b46d-2b119f13c2ff","permission_key":"staff:manage"}, 
 {"role_id":"11504f8c-ab9e-4ca3-b46d-2b119f13c2ff","permission_key":"treatments:manage"}, 
 {"role_id":"27f54023-bd8b-4962-a681-21a2c6359619","permission_key":"calendar:manage"}, 
 {"role_id":"27f54023-bd8b-4962-a681-21a2c6359619","permission_key":"clients:manage"}, 
 {"role_id":"27f54023-bd8b-4962-a681-21a2c6359619","permission_key":"dashboard:read"}, 
 {"role_id":"27f54023-bd8b-4962-a681-21a2c6359619","permission_key":"marketing:manage"}, 
 {"role_id":"27f54023-bd8b-4962-a681-21a2c6359619","permission_key":"orders:manage"}, 
 {"role_id":"27f54023-bd8b-4962-a681-21a2c6359619","permission_key":"pos:manage"}, 
 {"role_id":"27f54023-bd8b-4962-a681-21a2c6359619","permission_key":"products:manage"}, 
 {"role_id":"27f54023-bd8b-4962-a681-21a2c6359619","permission_key":"staff:manage"}, 
 {"role_id":"27f54023-bd8b-4962-a681-21a2c6359619","permission_key":"treatments:manage"}, 
 {"role_id":"38dee5de-2e2c-4526-bda8-c8216cfe81ba","permission_key":"calendar:manage"}, 
 {"role_id":"38dee5de-2e2c-4526-bda8-c8216cfe81ba","permission_key":"pos:manage"}, 
 {"role_id":"38dee5de-2e2c-4526-bda8-c8216cfe81ba","permission_key":"products:manage"}, 
 {"role_id":"38dee5de-2e2c-4526-bda8-c8216cfe81ba","permission_key":"staff:manage"}, 
 {"role_id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","permission_key":"billing:manage"}, 
 {"role_id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","permission_key":"calendar:manage"}, 
 {"role_id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","permission_key":"clients:manage"}, 
 {"role_id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","permission_key":"dashboard:read"}, 
 {"role_id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","permission_key":"marketing:manage"}, 
 {"role_id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","permission_key":"orders:manage"}, 
 {"role_id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","permission_key":"pos:manage"}, 
 {"role_id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","permission_key":"products:manage"}, 
 {"role_id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","permission_key":"settings:manage"}, 
 {"role_id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","permission_key":"staff:manage"}, 
 {"role_id":"a3dcab36-ce06-447a-8ae2-403c319e03f7","permission_key":"treatments:manage"}]'::json)
on conflict do nothing;

insert into public.marketplace_category
select * from json_populate_recordset(null::public.marketplace_category, '[{"id":"01900000-0000-4000-8000-000000000001","parent_id":null,"name":"Herenkapper","slug":"herenkapper","sort_order":1,"is_active":true,"created_at":"2026-09-24T19:02:58.049179+00:00","updated_at":"2026-09-24T19:02:58.049179+00:00"}, 
 {"id":"01900000-0000-4000-8000-000000000002","parent_id":null,"name":"Vrouwenkapper","slug":"vrouwenkapper","sort_order":2,"is_active":true,"created_at":"2026-09-24T19:02:58.049179+00:00","updated_at":"2026-09-24T19:02:58.049179+00:00"}, 
 {"id":"01900000-0000-4000-8000-000000000003","parent_id":null,"name":"Haar en styling","slug":"haar-en-styling","sort_order":3,"is_active":true,"created_at":"2026-09-24T19:02:58.049179+00:00","updated_at":"2026-09-24T19:02:58.049179+00:00"}, 
 {"id":"01900000-0000-4000-8000-000000000004","parent_id":null,"name":"Keratine","slug":"keratine","sort_order":4,"is_active":true,"created_at":"2026-09-24T19:02:58.049179+00:00","updated_at":"2026-09-24T19:02:58.049179+00:00"}, 
 {"id":"01900000-0000-4000-8000-000000000005","parent_id":null,"name":"Wenkbrauwen en wimpers","slug":"wenkbrauwen-en-wimpers","sort_order":5,"is_active":true,"created_at":"2026-09-24T19:02:58.049179+00:00","updated_at":"2026-09-24T19:02:58.049179+00:00"}, 
 {"id":"01900000-0000-4000-8000-000000000006","parent_id":null,"name":"Massagesalon","slug":"massagesalon","sort_order":6,"is_active":true,"created_at":"2026-09-24T19:02:58.049179+00:00","updated_at":"2026-09-24T19:02:58.049179+00:00"}, 
 {"id":"01900000-0000-4000-8000-000000000007","parent_id":null,"name":"Ontharing","slug":"ontharing","sort_order":7,"is_active":true,"created_at":"2026-09-24T19:02:58.049179+00:00","updated_at":"2026-09-24T19:02:58.049179+00:00"}, 
 {"id":"01900000-0000-4000-8000-000000000008","parent_id":null,"name":"Nagels","slug":"nagels","sort_order":8,"is_active":true,"created_at":"2026-09-24T19:02:58.049179+00:00","updated_at":"2026-09-24T19:02:58.049179+00:00"}, 
 {"id":"01900000-0000-4000-8000-000000000009","parent_id":null,"name":"Gezichtsbehandeling","slug":"gezichtsbehandeling","sort_order":9,"is_active":true,"created_at":"2026-09-24T19:02:58.049179+00:00","updated_at":"2026-09-24T19:02:58.049179+00:00"}, 
 {"id":"01900000-0000-4000-8000-00000000000a","parent_id":null,"name":"Make-up","slug":"make-up","sort_order":10,"is_active":true,"created_at":"2026-09-24T19:02:58.049179+00:00","updated_at":"2026-09-24T19:02:58.049179+00:00"}, 
 {"id":"01900000-0000-4000-8000-00000000000b","parent_id":null,"name":"Tatoeages en piercings","slug":"tatoeages-en-piercings","sort_order":11,"is_active":true,"created_at":"2026-09-24T19:02:58.049179+00:00","updated_at":"2026-09-24T19:02:58.049179+00:00"}]'::json)
on conflict do nothing;

insert into public.marketplace_category_translation
select * from json_populate_recordset(null::public.marketplace_category_translation, '[{"marketplace_category_id":"01900000-0000-4000-8000-000000000001","locale":"de","name":"Herrenfriseur"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000001","locale":"en","name":"Men''s barber"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000001","locale":"fr","name":"Coiffeur homme"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000001","locale":"nl","name":"Herenkapper"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000001","locale":"pt","name":"Barbeiro"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000002","locale":"de","name":"Damenfriseur"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000002","locale":"en","name":"Women''s hairdresser"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000002","locale":"fr","name":"Coiffeur femme"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000002","locale":"nl","name":"Vrouwenkapper"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000002","locale":"pt","name":"Cabeleireiro feminino"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000003","locale":"de","name":"Haar und Styling"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000003","locale":"en","name":"Hair and styling"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000003","locale":"fr","name":"Cheveux et coiffage"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000003","locale":"nl","name":"Haar en styling"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000003","locale":"pt","name":"Cabelo e styling"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000004","locale":"de","name":"Keratin"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000004","locale":"en","name":"Keratin"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000004","locale":"fr","name":"Kératine"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000004","locale":"nl","name":"Keratine"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000004","locale":"pt","name":"Queratina"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000005","locale":"de","name":"Augenbrauen und Wimpern"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000005","locale":"en","name":"Brows and lashes"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000005","locale":"fr","name":"Sourcils et cils"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000005","locale":"nl","name":"Wenkbrauwen en wimpers"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000005","locale":"pt","name":"Sobrancelhas e cílios"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000006","locale":"de","name":"Massagesalon"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000006","locale":"en","name":"Massage salon"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000006","locale":"fr","name":"Salon de massage"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000006","locale":"nl","name":"Massagesalon"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000006","locale":"pt","name":"Salão de massagem"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000007","locale":"de","name":"Haarentfernung"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000007","locale":"en","name":"Hair removal"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000007","locale":"fr","name":"Épilation"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000007","locale":"nl","name":"Ontharing"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000007","locale":"pt","name":"Depilação"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000008","locale":"de","name":"Nägel"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000008","locale":"en","name":"Nails"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000008","locale":"fr","name":"Ongles"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000008","locale":"nl","name":"Nagels"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000008","locale":"pt","name":"Unhas"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000009","locale":"de","name":"Gesichtsbehandlung"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000009","locale":"en","name":"Facial"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000009","locale":"fr","name":"Soin du visage"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000009","locale":"nl","name":"Gezichtsbehandeling"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-000000000009","locale":"pt","name":"Tratamento facial"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-00000000000a","locale":"de","name":"Make-up"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-00000000000a","locale":"en","name":"Makeup"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-00000000000a","locale":"fr","name":"Maquillage"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-00000000000a","locale":"nl","name":"Make-up"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-00000000000a","locale":"pt","name":"Maquiagem"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-00000000000b","locale":"de","name":"Tattoos und Piercings"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-00000000000b","locale":"en","name":"Tattoos and piercings"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-00000000000b","locale":"fr","name":"Tatouages et piercings"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-00000000000b","locale":"nl","name":"Tatoeages en piercings"}, 
 {"marketplace_category_id":"01900000-0000-4000-8000-00000000000b","locale":"pt","name":"Tatuagens e piercings"}]'::json)
on conflict do nothing;
