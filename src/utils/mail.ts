import nodemailer from "nodemailer";

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT ?? 587),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD,
  },
});

async function sendMail(to: string, subject: string, text: string) {
  await transporter.sendMail({
    from: process.env.MAIL_FROM,
    to,
    subject,
    text,
  });
}

export async function sendWelcomeEmail(
  to: string,
  firstName: string,
  role: "BUYER" | "SELLER",
) {
  const closing =
    role === "SELLER"
      ? "We're glad to have you selling on BidSphere.\n\nBest regards,\nThe BidSphere Team"
      : "We're glad to have you bidding on BidSphere.\n\nBest regards,\nThe BidSphere Team";

  const nextStep =
    role === "SELLER"
      ? "You can now create auctions and list items for sale."
      : "You can now browse auctions and place bids.";

  await sendMail(
    to,
    "Welcome to BidSphere",
    `Hi ${firstName},\n\nWelcome to BidSphere. Your email is verified and your account is ready. ${nextStep}\n\n${closing}`,
  );
}

export async function sendEmailVerificationOtp(to: string, otp: string) {
  await sendMail(
    to,
    "BidSphere email verification OTP",
    `Your email verification OTP is ${otp}. Use this code to activate your account. This OTP will expire in 10 minutes.`,
  );
}

export async function sendPasswordResetOtp(to: string, otp: string) {
  await sendMail(
    to,
    "BidSphere password reset OTP",
    `Your password reset OTP is ${otp}. This OTP will expire in 10 minutes.`,
  );
}

export async function sendAuctionApprovedEmail(
  to: string,
  firstName: string,
  auctionTitle: string,
  auctionId: string,
  status: "LIVE" | "SCHEDULED",
  startDate: Date,
) {
  const statusLine =
    status === "LIVE"
      ? "Your listing is now live and visible to buyers."
      : `Your listing is scheduled and will go live on ${new Date(startDate).toUTCString()}.`;

  const link = `${process.env.FRONTEND_URL}/my-auctions?id=${auctionId}`;

  await sendMail(
    to,
    `Auction approved: ${auctionTitle}`,
    `Dear ${firstName},

We are pleased to inform you that your auction "${auctionTitle}" has been reviewed and approved.

${statusLine}

You may view your listing here:
${link}

If you have any questions, please contact our support team.

Best regards,
The BidSphere Team`,
  );
}

export async function sendAuctionRejectedEmail(
  to: string,
  firstName: string,
  auctionTitle: string,
  auctionId: string,
  rejectionReason: string,
) {
  const link = `${process.env.FRONTEND_URL}/my-auctions?id=${auctionId}`;

  await sendMail(
    to,
    `Auction rejected: ${auctionTitle}`,
    `Dear ${firstName},

Thank you for submitting your auction "${auctionTitle}" for review. After careful consideration, we are unable to approve this listing at this time.

Reason for rejection:
${rejectionReason}

What you can do next:
- Review the reason above and update your auction details, images, or pricing as needed.
- Ensure your start and end times are still valid for a new submission.
- Submit the auction again for review from your seller dashboard.

Update and resubmit your listing here:
${link}

If you need further clarification, please contact our support team.

Best regards,
The BidSphere Team`,
  );
}

export async function sendAuctionWonEmail(
  to: string,
  firstName: string,
  itemTitle: string,
  itemId: string,
) {
  const paymentLink = `${process.env.FRONTEND_URL}/checkout/${itemId}`;

  await sendMail(
    to,
    `You won "${itemTitle}" — complete your payment`,
    `Dear ${firstName},
Congratulations! You won the auction for "${itemTitle}".
Please complete your payment within 48 hours to secure your item. If payment is not completed in time, the item may be offered to the next bidder.
Pay now:
${paymentLink}
Best regards,
The BidSphere Team`,
  );
}

export async function sendNoSaleEmail(
  to: string,
  firstName: string,
  itemTitle: string,
  auctionId: string,
) {
  const link = `${process.env.FRONTEND_URL}/my-auctions?id=${auctionId}`;

  await sendMail(
    to,
    `No sale: "${itemTitle}"`,
    `Dear ${firstName},

Your auction item "${itemTitle}" has ended without a valid sale. This usually means there were no bids, or the reserve price was not met.

You may update the listing and submit it again for review here:
${link}

Best regards,
The BidSphere Team`,
  );
}

export async function sendPaymentReminderEmail(
  to: string,
  firstName: string,
  itemTitle: string,
  itemId: string,
) {
  const paymentLink = `${process.env.FRONTEND_URL}/checkout/${itemId}`;

  await sendMail(
    to,
    `Payment reminder: "${itemTitle}"`,
    `Dear ${firstName},

This is a reminder that payment for "${itemTitle}" is due soon. You have less than 24 hours left to complete your payment. If payment is not received in time, the item may be offered to the next bidder.

Pay now:
${paymentLink}

Best regards,
The BidSphere Team`,
  );
}

export async function sendPaymentReceivedBuyerEmail(
  to: string,
  firstName: string,
  itemTitle: string,
  itemId: string,
  amount: number,
) {
  const link = `${process.env.FRONTEND_URL}/items/${itemId}`;

  await sendMail(
    to,
    `Payment confirmation: "${itemTitle}"`,
    `Dear ${firstName},

We have successfully received your payment of $${amount.toFixed(2)} for "${itemTitle}".

The seller will ship your item soon. You can view the item here:
${link}

Best regards,
The BidSphere Team`,
  );
}

export async function sendPaymentReceivedSellerEmail(
  to: string,
  firstName: string,
  itemTitle: string,
  itemId: string,
  amountPaid: number,
  sellerPayout: number,
) {
  const link = `${process.env.FRONTEND_URL}/my-payments`;
  const platformFee = Number((amountPaid - sellerPayout).toFixed(2));

  await sendMail(
    to,
    `Buyer paid: "${itemTitle}" — please ship`,
    `Dear ${firstName},

Good news. The buyer has completed payment for "${itemTitle}".

Payment summary:
- Amount paid by buyer: $${amountPaid.toFixed(2)}
- Platform fee: $${platformFee.toFixed(2)}
- Your payout: $${sellerPayout.toFixed(2)}

Please ship the item and mark it as shipped in your dashboard:
${link}

Best regards,
The BidSphere Team`,
  );
}