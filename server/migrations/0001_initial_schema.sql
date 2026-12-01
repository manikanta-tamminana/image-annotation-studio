BEGIN;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE identity_links (
  issuer text NOT NULL CHECK (length(trim(issuer)) > 0),
  subject text NOT NULL CHECK (length(trim(subject)) > 0),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  email text,
  email_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer, subject)
);
CREATE INDEX identity_links_user_id_idx ON identity_links (user_id);

CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workspace_members (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'annotator', 'reviewer')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user_id_idx ON workspace_members (user_id, workspace_id);

CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '',
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, workspace_id)
);
CREATE INDEX projects_workspace_created_idx ON projects (workspace_id, created_at DESC);

CREATE TABLE datasets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, project_id)
);
CREATE INDEX datasets_project_created_idx ON datasets (project_id, created_at DESC);

CREATE TABLE annotation_classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  color text NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (id, project_id)
);
CREATE UNIQUE INDEX annotation_classes_project_name_ci_idx
  ON annotation_classes (project_id, lower(name));

CREATE TABLE images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  dataset_id uuid NOT NULL,
  original_filename text NOT NULL CHECK (length(trim(original_filename)) > 0),
  media_type text NOT NULL CHECK (media_type IN ('image/png', 'image/jpeg')),
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  sha256 char(64) NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  object_key text NOT NULL UNIQUE CHECK (length(trim(object_key)) > 0),
  annotation_revision integer NOT NULL DEFAULT 0 CHECK (annotation_revision >= 0),
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, project_id),
  CONSTRAINT images_dataset_project_fk
    FOREIGN KEY (dataset_id, project_id)
    REFERENCES datasets (id, project_id) ON DELETE CASCADE
);
CREATE INDEX images_dataset_created_idx ON images (dataset_id, created_at DESC);
CREATE INDEX images_project_id_idx ON images (project_id);
CREATE INDEX images_sha256_idx ON images (project_id, sha256);

CREATE TABLE annotation_revisions (
  image_id uuid NOT NULL,
  project_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  author_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (image_id, revision),
  CONSTRAINT annotation_revisions_image_project_fk
    FOREIGN KEY (image_id, project_id)
    REFERENCES images (id, project_id) ON DELETE CASCADE
);
CREATE INDEX annotation_revisions_image_created_idx
  ON annotation_revisions (image_id, revision DESC);

CREATE TABLE annotations (
  image_id uuid NOT NULL,
  project_id uuid NOT NULL,
  revision integer NOT NULL,
  annotation_id text NOT NULL CHECK (length(trim(annotation_id)) > 0),
  class_id uuid NOT NULL,
  x double precision NOT NULL CHECK (x >= 0 AND x < 'Infinity'::double precision),
  y double precision NOT NULL CHECK (y >= 0 AND y < 'Infinity'::double precision),
  width double precision NOT NULL CHECK (width > 0 AND width < 'Infinity'::double precision),
  height double precision NOT NULL CHECK (height > 0 AND height < 'Infinity'::double precision),
  PRIMARY KEY (image_id, revision, annotation_id),
  CONSTRAINT annotations_revision_fk
    FOREIGN KEY (image_id, revision)
    REFERENCES annotation_revisions (image_id, revision) ON DELETE CASCADE,
  CONSTRAINT annotations_image_project_fk
    FOREIGN KEY (image_id, project_id)
    REFERENCES images (id, project_id) ON DELETE CASCADE,
  CONSTRAINT annotations_class_project_fk
    FOREIGN KEY (class_id, project_id)
    REFERENCES annotation_classes (id, project_id) ON DELETE RESTRICT
);
CREATE INDEX annotations_class_id_idx ON annotations (class_id);

COMMIT;
