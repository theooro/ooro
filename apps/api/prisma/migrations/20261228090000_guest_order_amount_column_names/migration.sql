-- Releases older than the decimal widening declare these columns as Int and would
-- silently drop paise after a rollback. New names make such a release fail loudly
-- instead. Values and types are unchanged. See docs/ARCHITECTURE.md, Rollback.
ALTER TABLE "GuestCampaignOrder" RENAME COLUMN "subtotal" TO "subtotalAmount";
ALTER TABLE "GuestCampaignOrder" RENAME COLUMN "tax" TO "taxAmount";
ALTER TABLE "GuestCampaignOrder" RENAME COLUMN "total" TO "totalAmount";
ALTER TABLE "GuestCampaignOrder" RENAME COLUMN "refundAmount" TO "refundedAmount";
