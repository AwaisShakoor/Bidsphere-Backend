function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function brandLogoMarkup(logoSrc: string) {
  const src = escapeHtml(logoSrc);

  return `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto;">
                  <tr>
                    <td align="center" valign="middle" width="168" height="42" background="${src}" style="width:168px;height:42px;background-color:#ffffff;background-image:url('${src}');background-repeat:no-repeat;background-position:center center;background-size:contain;font-size:0;line-height:0;">
                      <span style="display:none;font-size:0;line-height:0;color:#ffffff;">BidSphere</span>
                    </td>
                  </tr>
                </table>`;
}

function otpDigitBoxes(otp: string) {
  const cells = otp
    .split("")
    .map(
      (digit, index) =>
        `${index > 0 ? `<td width="8" style="font-size:0;line-height:0;">&nbsp;</td>` : ""}<td align="center" valign="middle" width="44" height="52" style="width:44px;height:52px;border:1px solid #e3e1da;border-radius:10px;background:#ffffff;font-family:Consolas,Monaco,monospace;font-size:22px;font-weight:600;color:#0a0a0a;line-height:52px;">${digit}</td>`,
    )
    .join("");

  return `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto;"><tr>${cells}</tr></table>`;
}

export function buildOtpEmailHtml(options: {
  heading: string;
  intro: string;
  otp: string;
  codeLabel: string;
  logoSrc: string;
}) {
  const otp = escapeHtml(options.otp);
  const preheader = escapeHtml(
    `${options.heading}. This code expires in 10 minutes.`,
  );

  return `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background:#f9f7ee;font-family:Arial,Helvetica,sans-serif;color:#0a0a0a;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;font-size:1px;line-height:1px;">${preheader}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9f7ee;padding:36px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#ffffff;border-radius:16px;border:1px solid #e3e1da;">
            <tr>
              <td align="center" style="padding:32px 32px 0;">
                ${brandLogoMarkup(options.logoSrc)}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 32px 0;text-align:center;">
                <h1 style="margin:0 0 8px;font-size:24px;line-height:1.3;font-weight:600;color:#0a0a0a;">${escapeHtml(options.heading)}</h1>
                <p style="margin:0;font-size:15px;line-height:1.6;color:#5b675e;">${escapeHtml(options.intro)}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 32px 8px;text-align:center;">
                <p style="margin:0 0 14px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#5b675e;font-weight:700;">${escapeHtml(options.codeLabel)}</p>
                <div style="-webkit-user-select:all;user-select:all;">
                  ${otpDigitBoxes(otp)}
                </div>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:18px 32px 8px;">
                <table role="presentation" cellpadding="0" cellspacing="0" align="center">
                  <tr>
                    <td align="center" bgcolor="#e5f3e9" style="padding:8px 16px;background-color:#e5f3e9;border:1px solid #9ec9ae;border-radius:20px;font-size:13px;line-height:18px;font-weight:600;color:#005e31;">This code expires in 10 minutes</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px 32px;text-align:center;">
                <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#5b675e;">Do not share this code with anyone.</p>
                <p style="margin:0;font-size:12px;line-height:1.5;color:#8a918c;">If you did not request this code, you can ignore this email.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function buildOtpEmailText(options: {
  heading: string;
  intro: string;
  otp: string;
}) {
  return [
    options.heading,
    "",
    options.intro,
    "",
    options.otp,
    "",
    "This code expires in 10 minutes.",
    "Do not share this code with anyone.",
    "If you did not request this code, you can ignore this email.",
  ].join("\n");
}
