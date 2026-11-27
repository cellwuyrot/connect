-- Retire AI and games without silently destroying user data. The only allowed
-- catalogue row is the untouched seed from 20260804000000_games_catalog.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "AiChat") OR EXISTS (SELECT 1 FROM "AiMessage")
     OR EXISTS (SELECT 1 FROM "GameRoom") OR EXISTS (SELECT 1 FROM "GamePlayer")
     OR EXISTS (SELECT 1 FROM "GameInvite")
     OR EXISTS (SELECT 1 FROM "SiteConfig" WHERE "key" IN ('ai_api_key','ai_model','ai_system_prompt','ai_provider'))
     OR EXISTS (
       SELECT 1 FROM "GameEntry" WHERE NOT (
         "id" = 'game_velderan' AND "slug" = 'velderan'
         AND "title" = 'Перо Измерений: Вельд''Эран'
         AND "description" = 'Стратегическая настольная игра в мире тёмного фэнтези. Управляйте фракциями, ведите армии, призывайте богов и завоёвывайте континенты.'
         AND "cover" IS NOT DISTINCT FROM '/games/velderan/map.png'
         AND "players" = '2-10 игроков' AND "tags" = 'Стратегия, PvP, Настольная, Фэнтези'
         AND "kind" = 'OWN' AND "active" = true AND "sortOrder" = 0
         AND "launchUrl" = '/games/velderan' AND "apiBaseUrl" = '' AND "apiKey" IS NULL
         AND "linkState" = 'PENDING' AND "linkError" = '' AND "partnerName" = ''
         AND "onlinePlayers" IS NULL AND "lastSyncAt" IS NULL AND "createdAt" = "updatedAt"
       )
     ) THEN
    RAISE EXCEPTION 'AI or game data exists. Back it up and resolve it explicitly before this migration.';
  END IF;
END $$;

DROP TABLE "AiMessage";
DROP TABLE "AiChat";
DROP TABLE "GameInvite";
DROP TABLE "GamePlayer";
DROP TABLE "GameRoom";
DROP TABLE "GameEntry";
