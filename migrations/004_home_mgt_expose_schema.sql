-- 004_home_mgt_expose_schema.sql
-- Expose home_mgt schema to PostgREST alongside existing schemas and reload config

alter role authenticator set pgrst.db_schemas = 'public, graphql_public, inventory, my_places, home_mgt';
notify pgrst, 'reload config';
