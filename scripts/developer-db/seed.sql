-- Hand-authored fixtures only; never import a dump or call the admin/driver seed.
INSERT INTO "LayoutTemplate" (id, name, mode, preset, "profileId", "draftContract", "updatedAt")
VALUES ('11111111-1111-4111-8111-111111111111', 'Synthetic portrait card', 'PORTRAIT', 'FULLSCREEN_AD', 'synthetic-ui', '{"synthetic":true,"title":"UI development card","background":"#112233"}', now());
INSERT INTO "LayoutRevision" (id, "templateId", revision, contract, "contractHash", validation)
VALUES ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 1, '{"synthetic":true,"title":"UI development card"}', 'synthetic-fixture-v1', '{"synthetic":true}');
INSERT INTO "NewsAnnouncement" (id, text, city, "updatedAt") VALUES
('33333333-3333-4333-8333-333333333333', 'Synthetic announcement for layout testing', 'Test City', now());
