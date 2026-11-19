import { commerce } from "../../lib/config.js";

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

/** Starter static pages, seeded with update: {} so the owner's edits are never overwritten. */
export function defaultPages() {
  const { freeDeliveryThresholdPaise, deliveryFeePaise } = commerce();
  const free = rupees(freeDeliveryThresholdPaise);
  const fee = rupees(deliveryFeePaise);
  return [
    {
      slug: "about-us",
      title: "About us",
      seoDescription: "Boon Baby: your one-stop essential for your baby. Premium baby clothing, accessories, maternity wear and daily essentials.",
      body: `At Boon Baby, we believe the first years deserve the softest start. **Your one-stop essential for your baby.**

We're a home for everything little: premium baby clothing that feels gentle on delicate skin, accessories that make everyday moments a little more special, and maternity wear designed for comfort through every stage of the journey. From newborn must-haves to daily essentials, each piece in our collection is hand-picked for quality, comfort and charm.

We know parenting is full of big decisions, so shopping for your little one should feel easy and joyful. Walk into any of our stores and our team will help you find the perfect fit, or shop online from home and enjoy free delivery on orders above ${free}.

Boon Baby: made for tiny hands, little feet and the big love that surrounds them.`,
    },
    {
      slug: "contact",
      title: "Contact us",
      seoDescription: "How to reach the Boon Baby team about orders, returns and products.",
      body: `We are happy to help with orders, sizing and returns.

## Order questions

Track any order from the **Track order** link at the top of the site using your order number and phone number. Signed-in customers can see every order under **My account**.

## Store visits

You are welcome to visit a Boon Baby store to see our range in person.

We reply to messages within one working day, Monday to Saturday.`,
    },
    {
      slug: "shipping-policy",
      title: "Shipping policy",
      seoDescription: `Delivery across India. Free delivery on orders of ${free} or more.`,
      body: `We deliver to serviceable pincodes across India.

## Delivery charges

- Orders of **${free} or more** ship free.
- Orders below ${free} carry a delivery fee of ${fee}, shown at checkout before you pay.

## Dispatch and delivery

- Orders are packed and dispatched within 1–2 working days of payment.
- Most orders arrive within 3–7 working days of dispatch, depending on your location.
- You will receive tracking details once your order ships.

## Payment

All orders are prepaid through Cashfree using UPI, cards, netbanking or wallets. We do not offer cash on delivery.`,
    },
    {
      slug: "returns-refunds",
      title: "Returns and refunds",
      seoDescription: "Easy returns on unused items within 7 days of delivery, with refunds to your original payment method.",
      body: `We want every piece to be right for your little one.

## Returns

- Request a return within **7 days of delivery**.
- Items must be unused, unwashed and in their original packaging with tags attached.
- For hygiene reasons, opened diapers, feeding items, skincare and innerwear cannot be returned.

## Damaged or wrong items

If something arrives damaged or is not what you ordered, tell us within 48 hours of delivery with photos and we will arrange a replacement or full refund.

## Refunds

Approved refunds go back to your original payment method through Cashfree within 5–7 working days after we receive the item.`,
    },
    {
      slug: "privacy-policy",
      title: "Privacy policy",
      seoDescription: "How Boon Baby collects, uses and protects your personal information.",
      body: `This policy explains what we collect and why.

## What we collect

- Your name, phone number, email and delivery addresses, to process and deliver orders.
- Order history, to provide support and handle returns.

## Payments

Payments are handled by Cashfree. We never see or store your full card or UPI details.

## How we use your data

We use your details only to fulfil orders, send order updates and, if you subscribe, share offers. You can unsubscribe at any time.

## Sharing

We share delivery details only with our courier partners and payment details only with our payment gateway. We do not sell your data.

## Your choices

You can ask us to correct or delete your personal information, subject to records we must keep by law.`,
    },
    {
      slug: "terms",
      title: "Terms and conditions",
      seoDescription: "The terms that apply when you shop with Boon Baby.",
      body: `By using this website and placing an order you agree to these terms.

## Orders and pricing

- All prices are in Indian rupees (INR) and include GST.
- An order is confirmed once payment succeeds. We may cancel and fully refund an order if an item is out of stock or a price is shown in error.

## Payment

Orders are prepaid online through Cashfree. Cash on delivery is not available.

## Delivery and returns

Delivery is covered by our Shipping policy and returns by our Returns and refunds policy.

## Product information

We describe products as accurately as we can. Colours may vary slightly from screen to screen.

## Governing law

These terms are governed by the laws of India.`,
    },
  ].map((p) => ({ ...p, seoTitle: p.title, isPublished: true }));
}
