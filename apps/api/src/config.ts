import { z } from 'zod';

/** Environment, validated once at start-up so a missing setting fails loudly. */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4100),
  WEB_ORIGIN: z.string().default('http://localhost:5273'),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  LIVE_DEMO: z.stringbool().default(false),
  // The family portal's Telegram bot (create it with @BotFather). Without a token the bot is simply off.
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_BOT_USERNAME: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment:', z.prettifyError(parsed.error));
  process.exit(1);
}
export const config = parsed.data;
export const isProduction = config.NODE_ENV === 'production';
