# Veya Node.js SDK (`veya-node`)

The official zero-dependency Node.js & TypeScript SDK for the **Veya Merchant OS API v1.1** (`https://veyaos.xyz/api/v1`).

Accept zero-custody **Bitcoin** and **RGB (USDT via UTEXO)** payments, issue live invoices 24/7 from your **Owner Receive Pool**, embed Veya Checkout modals, manage customers, and verify HMAC-SHA256 webhooks with constant-time security.

## Features

- **Zero Runtime Dependencies:** Built directly on Node's native `fetch` and `crypto`.
- **TypeScript Native:** Full types for invoices, overpayment variance, receive pool health, webhooks, and structured errors.
- **Built-in Idempotency & Retries:** Automatic exponential backoff with jitter on `429` / `5xx` responses using your `Idempotency-Key`.
- **Hardened Webhooks:** Constant-time `crypto.timingSafeEqual` HMAC-SHA256 verification with 5-minute replay protection (`verify` and `verifyBuffer`).
- **Owner Receive Pool Aware:** Typed `VeyaWalletLockedError` (`423 RECEIVE_POOL_EMPTY`) and `veya.account.retrieve()` pool telemetry.

## Installation

```bash
npm install veya-node
# or
yarn add veya-node
# or
pnpm add veya-node
```

**Requirements:** Node.js `18.0.0` or higher.

## Initialization

Create a scoped API key in your Veya Dashboard under **Developers → API Keys**:

```ts
import { Veya } from 'veya-node';

const veya = new Veya({
  // Live keys start with vk_ut_... | Test keys start with vk_test_...
  apiKey: process.env.VEYA_API_KEY!,
  // Optional: required only when verifying incoming webhooks
  webhookSecret: process.env.VEYA_WEBHOOK_SECRET,
});
```

## Usage

### 1. Account & Receive Pool Health

Check your workspace status and how many unused public witness slots remain in your **Owner Receive Pool**:

```ts
const account = await veya.account.retrieve();
console.log(account.storeName, account.receivePool.available);
```

### 2. Invoices

#### Create an Invoice

In live mode (`vk_ut_...`), Veya atomically claims a fresh receive slot from your Owner Receive Pool (`FOR UPDATE SKIP LOCKED`), even while the owner's browser wallet is locked or offline.

```ts
import { VeyaWalletLockedError } from 'veya-node';

try {
  const invoice = await veya.invoices.create(
    {
      amount: 150.0,
      currency: 'USDT', // 'USDT' or 'BTC'
      description: 'Order #1234 (Pro Plan)',
      customerEmail: 'alice@example.com',
      customerName: 'Alice Smith',
    },
    'order_1234' // Idempotency key for safe retries
  );

  // Redirect to hosted checkout or open via VeyaCheckout.open({ invoiceNum })
  console.log(invoice.invoiceNum, invoice.checkoutUrl);
} catch (error) {
  if (error instanceof VeyaWalletLockedError) {
    console.error('Owner receive pool empty. Unlock Veya Wallet to refill.');
  } else {
    console.error('Failed to create invoice:', error);
  }
}
```

#### Retrieve an Invoice (by CUID or `INV-XXXXXXXX`)

```ts
const invoice = await veya.invoices.retrieve('INV-A1B2C3D4');

if (invoice.status === 'PAID') {
  console.log({
    settledAmount: invoice.settledAmount,
    variance: invoice.variance, // Positive value if customer overpaid
    txHash: invoice.txHash,
    receiptUrl: invoice.receiptUrl,
  });
}
```

#### List Invoices (Cursor Pagination)

```ts
const { data, pagination } = await veya.invoices.list({
  status: 'PAID',
  limit: 20,
});

console.log(`Loaded ${data.length} invoices. Has more:`, pagination.hasMore);
```

#### Cancel an Invoice

```ts
await veya.invoices.cancel('clxt123abc0000abcde');
```

### 3. Drop-In Checkout Modal (`embed.js`)

Open Veya Checkout as a sleek overlay inside your own website instead of redirecting away:

```html
<script src="https://veyaos.xyz/embed.js"></script>
<button onclick="VeyaCheckout.open({
  invoiceNum: 'INV-A1B2C3D4',
  onPaid: (e) => console.log('Paid:', e.txHash, e.receiptUrl),
  onClose: () => console.log('Closed')
})">
  Pay with Veya
</button>
```

### 4. Customers

```ts
const customer = await veya.customers.create(
  { name: 'Bob Jones', email: 'bob@example.com', phone: '+1234567890' },
  'user_bob123'
);

const fetched = await veya.customers.retrieve(customer.id);
const updated = await veya.customers.update(customer.id, { name: 'Robert Jones' });
const { data: customers } = await veya.customers.list({ limit: 25 });
```

### 5. Webhooks

#### Manage Webhooks & Inspect Deliveries

```ts
// Register endpoint (returns one-time whsec_... signing secret)
const endpoint = await veya.webhooks.register('https://api.mysite.com/webhooks/veya');

// Inspect current config
const current = await veya.webhooks.retrieve();

// Fire a signed webhook.test ping (rate-limited to 10/min)
const ping = await veya.webhooks.test();

// Inspect recent delivery logs
const { data: deliveries } = await veya.webhooks.deliveries(25);

// Remove endpoint
await veya.webhooks.remove();
```

#### Verify Webhook Signatures (Express.js)

> **CRITICAL:** Always pass the **raw, unparsed request body** (`Buffer` or `string`) before any JSON parser touches it.

```ts
import express from 'express';
import { Veya, VeyaWebhookSignatureError } from 'veya-node';

const app = express();
const veya = new Veya({
  apiKey: process.env.VEYA_API_KEY!,
  webhookSecret: process.env.VEYA_WEBHOOK_SECRET!,
});

app.post('/webhooks/veya', express.raw({ type: 'application/json' }), (req, res) => {
  const signature = req.headers['x-veya-signature'] as string;

  try {
    const event = veya.webhooks.verifyBuffer(req.body, signature);

    if (event.event === 'invoice.paid') {
      const { invoiceNum, settledAmount, variance, txHash, receiptUrl } = event.invoice;
      console.log('Settled:', { invoiceNum, settledAmount, variance, txHash, receiptUrl });
    }

    res.status(200).json({ received: true });
  } catch (error) {
    if (error instanceof VeyaWebhookSignatureError) {
      return res.status(400).send('Invalid signature');
    }
    return res.status(500).send('Server error');
  }
});
```

#### Verify Webhook Signatures (Next.js App Router)

```ts
import { Veya } from 'veya-node';

const veya = new Veya({
  apiKey: process.env.VEYA_API_KEY!,
  webhookSecret: process.env.VEYA_WEBHOOK_SECRET!,
});

export async function POST(req: Request) {
  const rawBody = await req.text();
  const signature = req.headers.get('x-veya-signature');
  if (!signature) return new Response('Missing signature', { status: 400 });

  try {
    const event = veya.webhooks.verify(rawBody, signature);
    if (event.event === 'invoice.paid') {
      // Fulfill order idempotently using event.invoice.invoiceNum
    }
    return Response.json({ received: true });
  } catch {
    return new Response('Invalid signature', { status: 400 });
  }
}
```

## Error Handling

```ts
import {
  VeyaAuthenticationError,
  VeyaRateLimitError,
  VeyaValidationError,
  VeyaWalletLockedError,
} from 'veya-node';

try {
  await veya.invoices.create({ amount: 50, currency: 'USDT' });
} catch (error) {
  if (error instanceof VeyaWalletLockedError) {
    console.error('Receive pool empty (423): unlock Veya Wallet.');
  } else if (error instanceof VeyaValidationError) {
    console.error('Validation failed:', error.message);
  } else if (error instanceof VeyaRateLimitError) {
    console.error(`Rate limited. Retry after ${error.retryAfter}s.`);
  } else if (error instanceof VeyaAuthenticationError) {
    console.error('Invalid or revoked API key.');
  }
}
```

## Security

- **API Key Masking:** Logging the `veya` client redacts your key (`vk_ut_ab...[REDACTED]`).
- **Constant-Time Verification:** Webhooks use `crypto.timingSafeEqual` to prevent timing attacks.
- **Replay Protection:** Signatures older than 5 minutes are rejected.

## Documentation & Support

- Full Docs: [https://veyaos.xyz/docs](https://veyaos.xyz/docs)
- Support: [support@veyaos.xyz](mailto:support@veyaos.xyz)
