-- Run against a disposable PostgreSQL database after 0001_initial_schema.sql.
-- The transaction is rolled back; no fixtures are kept.
BEGIN;
DO $$
DECLARE
  user_a uuid := gen_random_uuid();
  user_b uuid := gen_random_uuid();
  workspace_a uuid := gen_random_uuid();
  workspace_b uuid := gen_random_uuid();
  project_a uuid := gen_random_uuid();
  project_b uuid := gen_random_uuid();
  dataset_a uuid := gen_random_uuid();
  dataset_b uuid := gen_random_uuid();
  class_a uuid := gen_random_uuid();
  class_b uuid := gen_random_uuid();
  image_a uuid := gen_random_uuid();
  image_b uuid := gen_random_uuid();
  should_fail boolean;
BEGIN
  INSERT INTO users (id, display_name) VALUES (user_a, 'Test Owner'), (user_b, 'Test Annotator');
  INSERT INTO workspaces (id, name, created_by_user_id)
    VALUES (workspace_a, 'Workspace A', user_a), (workspace_b, 'Workspace B', user_b);
  INSERT INTO workspace_members (workspace_id, user_id, role)
    VALUES (workspace_a, user_a, 'owner'), (workspace_a, user_b, 'annotator'), (workspace_b, user_b, 'owner');
  INSERT INTO projects (id, workspace_id, name, created_by_user_id)
    VALUES (project_a, workspace_a, 'Project A', user_a), (project_b, workspace_b, 'Project B', user_b);
  INSERT INTO datasets (id, project_id, name, created_by_user_id)
    VALUES (dataset_a, project_a, 'Dataset A', user_a), (dataset_b, project_b, 'Dataset B', user_b);
  INSERT INTO annotation_classes (id, project_id, name, color)
    VALUES (class_a, project_a, 'Crack', '#bd4e71'), (class_b, project_b, 'Scratch', '#e27636');

  INSERT INTO images (id, project_id, dataset_id, original_filename, media_type, byte_size, width, height, sha256, object_key, created_by_user_id)
    VALUES
      (image_a, project_a, dataset_a, 'sample.png', 'image/png', 128, 640, 480, repeat('a', 64), 'test/workspace-a/sample.png', user_a),
      (image_b, project_b, dataset_b, 'other.jpg', 'image/jpeg', 256, 320, 240, repeat('b', 64), 'test/workspace-b/other.jpg', user_b);

  INSERT INTO annotation_revisions (image_id, project_id, revision, author_user_id)
    VALUES (image_a, project_a, 1, user_b);
  INSERT INTO annotations (image_id, project_id, revision, annotation_id, class_id, x, y, width, height)
    VALUES (image_a, project_a, 1, 'box-1', class_a, 24.5, 32, 120, 90);

  should_fail := false;
  BEGIN
    INSERT INTO images (project_id, dataset_id, original_filename, media_type, byte_size, width, height, sha256, object_key, created_by_user_id)
      VALUES (project_a, dataset_b, 'cross-project.png', 'image/png', 128, 10, 10, repeat('c', 64), 'bad/cross-project.png', user_a);
  EXCEPTION WHEN foreign_key_violation THEN
    should_fail := true;
  END;
  IF NOT should_fail THEN RAISE EXCEPTION 'Expected dataset/project ownership constraint to reject image'; END IF;

  should_fail := false;
  BEGIN
    INSERT INTO annotations (image_id, project_id, revision, annotation_id, class_id, x, y, width, height)
      VALUES (image_a, project_a, 1, 'foreign-class', class_b, 0, 0, 5, 5);
  EXCEPTION WHEN foreign_key_violation THEN
    should_fail := true;
  END;
  IF NOT should_fail THEN RAISE EXCEPTION 'Expected annotation class/project constraint to reject class'; END IF;

  should_fail := false;
  BEGIN
    INSERT INTO annotations (image_id, project_id, revision, annotation_id, class_id, x, y, width, height)
      VALUES (image_a, project_a, 1, 'bad-bounds', class_a, -1, 0, 5, 5);
  EXCEPTION WHEN check_violation THEN
    should_fail := true;
  END;
  IF NOT should_fail THEN RAISE EXCEPTION 'Expected geometry check to reject negative x'; END IF;

  should_fail := false;
  BEGIN
    INSERT INTO annotations (image_id, project_id, revision, annotation_id, class_id, x, y, width, height)
      VALUES (image_a, project_a, 1, 'nan-bounds', class_a, 'NaN'::double precision, 0, 5, 5);
  EXCEPTION WHEN check_violation THEN
    should_fail := true;
  END;
  IF NOT should_fail THEN RAISE EXCEPTION 'Expected geometry check to reject NaN'; END IF;
END $$;
ROLLBACK;
