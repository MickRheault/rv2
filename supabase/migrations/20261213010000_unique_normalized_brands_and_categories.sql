-- Prevent case- and whitespace-variant duplicates in brands and categories
-- under retries and simultaneous requests while keeping Row Level Security enabled.
-- Issue #272: Admin brand/category creation in REST and admin-only MCP tools.

CREATE UNIQUE INDEX IF NOT EXISTS brands_name_normalized_unique_idx
  ON public.brands (lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))));

CREATE UNIQUE INDEX IF NOT EXISTS categories_name_normalized_unique_idx
  ON public.categories (lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))));
