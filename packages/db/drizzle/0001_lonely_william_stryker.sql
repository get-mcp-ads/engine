CREATE UNIQUE INDEX "memberships_single_owner_idx" ON "memberships" USING btree ("user_id") WHERE "memberships"."role" = 'owner';
