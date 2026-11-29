import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleCors } from './_lib/cors.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

async function ensureJsonBody(req: VercelRequest) {
  if (req.body !== undefined || req.method === 'GET' || req.method === 'HEAD') {
    return;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf-8') : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) {
    req.body = {};
    return;
  }

  try {
    req.body = JSON.parse(raw);
  } catch {
    req.body = raw;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (handleCors(req, res)) return;
  let action = req.query.action as string;

  // If query action is missing or literal string, try extracting from URL path
  if (!action || action.startsWith(':') || action.startsWith('$')) {
    action = (req.url || '').split('/').pop()?.split('?')[0] || '';
  }

  console.log(`Stripe Handler: detected action=${action}, query=`, req.query, 'url=', req.url);

  try {
    if (action === 'webhook') {
      const webhookHandler = (await import('./_stripe/webhook.js')).default;
      return await webhookHandler(req, res);
    }

    await ensureJsonBody(req);

    let subHandler;
    switch (action) {
      case 'create-checkout-session':
        subHandler = (await import('./_stripe/create-checkout-session.js')).default;
        break;
      case 'verify-session':
        subHandler = (await import('./_stripe/verify-session.js')).default;
        break;
      case 'payment-intent':
      case 'create-payment-intent':
        subHandler = (await import('./_stripe/create-payment-intent.js')).default;
        break;
      case 'verify-payment-intent':
        subHandler = (await import('./_stripe/verify-payment-intent.js')).default;
        break;
      case 'config': {
        const { getStripePublishableKey, getStripeSecretKey } = await import('./_stripe/_stripe-key.js');
        const pubKey = getStripePublishableKey();
        const secKey = getStripeSecretKey();
        return res.status(200).json({
          publishableKey: pubKey,
          hasSecretKey: !!secKey && secKey.length > 10,
        });
      }
      case 'status': {
        const { getStripeSecretKey } = await import('./_stripe/_stripe-key.js');
        const secKey = getStripeSecretKey();
        return res.status(200).json({
          status: 'ok',
          message: 'Stripe Handler is active',
          stripeConfigured: !!secKey && secKey.length > 10,
          vercelEnv: process.env.VERCEL_ENV || 'unknown',
        });
      }
      default:
        return res.status(404).json({ message: `Action '${action}' not found in Stripe Handler` });
    }
    return await subHandler(req, res);
  } catch (error) {
    console.error(`Stripe Handler Error [${action}]:`, error);
    return res.status(500).json({
      message: 'Internal server error in stripe handler.',
    });
  }
}
