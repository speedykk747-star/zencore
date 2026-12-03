import nodemailer from 'nodemailer';

function getGmailCredentials() {
  const user = process.env.GMAIL_USER?.trim();
  const pass = process.env.GMAIL_APP_PASSWORD?.trim();
  if (!user || !pass) {
    throw new Error(
      'Gmail SMTP is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD in environment variables.'
    );
  }
  return { user, pass };
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendCallInviteEmail({
  to,
  recipientName,
  callUrl,
  callerName = 'K',
}) {
  const cleanTo = String(to ?? '').trim();
  if (!cleanTo || !cleanTo.includes('@')) {
    throw new Error('A valid recipient email address is required.');
  }

  const cleanUrl = String(callUrl ?? '').trim();
  if (!cleanUrl) {
    throw new Error('Call URL is required.');
  }

  const cleanRecipient = String(recipientName ?? 'there').trim() || 'there';
  const cleanCaller = String(callerName ?? 'K').trim() || 'K';
  const { user, pass } = getGmailCredentials();

  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: {
      user,
      pass,
    },
  });

  const subject = `ZEN Voice Call from ${cleanCaller}`;
  const text = [
    `Hi ${cleanRecipient},`,
    '',
    `${cleanCaller} asked ZEN to connect with you for a quick voice call.`,
    '',
    `Join the call room (expires in 30 minutes):`,
    cleanUrl,
    '',
    '— ZEN Core',
  ].join('\n');

  const safeRecipient = escapeHtml(cleanRecipient);
  const safeCaller = escapeHtml(cleanCaller);
  const safeUrl = escapeHtml(cleanUrl);

  const html = `
<div style="background:#000000;color:#e4e4e7;font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;padding:32px 24px;">
  <div style="max-width:480px;margin:0 auto;border:1px solid #27272a;background:#09090b;padding:28px;">
    <div style="font-family:ui-monospace,monospace;font-size:11px;letter-spacing:0.2em;color:#71717a;text-transform:uppercase;margin-bottom:16px;">
      ZEN // VOICE DISPATCH
    </div>
    <p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#f4f4f5;">
      Hi ${safeRecipient},
    </p>
    <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#a1a1aa;">
      ${safeCaller} asked ZEN to connect with you for a quick voice call. This room expires in 30 minutes.
    </p>
    <a href="${safeUrl}" style="display:inline-block;background:#f4f4f5;color:#000000;font-family:ui-monospace,monospace;font-size:12px;font-weight:600;letter-spacing:0.12em;text-decoration:none;padding:12px 22px;text-transform:uppercase;">
      JOIN VOICE CALL
    </a>
    <p style="margin:24px 0 0;font-family:ui-monospace,monospace;font-size:11px;color:#52525b;word-break:break-all;">
      ${safeUrl}
    </p>
  </div>
</div>`.trim();

  const info = await transporter.sendMail({
    from: `"ZEN Core" <${user}>`,
    to: cleanTo,
    subject,
    text,
    html,
  });

  return {
    messageId: info.messageId,
    accepted: info.accepted,
    to: cleanTo,
  };
}
