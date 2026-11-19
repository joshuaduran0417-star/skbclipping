-- Gaming module (facecam on top, gameplay below, 9:16) is under construction:
-- visible to admins only until it is turned on per platform in /admin.
INSERT INTO feature_flags (key, description, web_enabled, ios_enabled, admins_bypass)
VALUES (
    'gaming',
    'Gaming module at /gaming: facecam on top, gameplay below, 9:16. Admins only while it is built. Turn on per platform when it opens to users.',
    false,
    false,
    true
)
ON CONFLICT (key) DO NOTHING;
