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
  // SMS / WhatsApp: MSG_PROVIDER = log (records only, default) | twilio | http (any SMS gateway that accepts a JSON POST).
  MSG_PROVIDER: z.enum(['log', 'twilio', 'http']).default('log'),
  MSG_SENDER: z.string().default('IWAA'),
  TWILIO_SID: z.string().optional(), TWILIO_TOKEN: z.string().optional(), TWILIO_FROM: z.string().optional(), TWILIO_WHATSAPP_FROM: z.string().optional(), TWILIO_BASE: z.string().default('https://api.twilio.com'),
  SMS_HTTP_URL: z.string().optional(), SMS_HTTP_TOKEN: z.string().optional(),
  // The AI assistant (Claude). Without a key the assistant is off; report drafting falls back to a fixed template.
  ANTHROPIC_API_KEY: z.string().optional(), ANTHROPIC_BASE: z.string().default('https://api.anthropic.com'),
  // Or Google Gemini (https://aistudio.google.com/apikey): used when GEMINI_API_KEY is set. The free tier allows few requests a day per model, so fallbacks are tried when one runs out.
  GEMINI_API_KEY: z.string().optional(), GEMINI_MODEL: z.string().default('gemini-3.5-flash'), GEMINI_FALLBACK_MODELS: z.string().default('gemini-3.1-flash-lite,gemini-3-flash-preview'), GEMINI_BASE: z.string().default('https://generativelanguage.googleapis.com'),
  AI_MODEL: z.string().default('claude-sonnet-5-5'), AI_DAILY_LIMIT: z.coerce.number().int().positive().default(80),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment:', z.prettifyError(parsed.error));
  process.exit(1);
}
export const config = parsed.data;
export const isProduction = config.NODE_ENV === 'production';
