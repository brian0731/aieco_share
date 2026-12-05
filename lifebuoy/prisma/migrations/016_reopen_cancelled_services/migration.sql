ALTER TABLE services ADD INDEX services_post_lookup (community_id, post_id);
ALTER TABLE services DROP INDEX community_id;
