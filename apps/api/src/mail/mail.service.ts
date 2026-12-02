import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';

export interface Mail {
  to: string;
  subject: string;
  /** Plain text first: it is what spam filters and screen readers trust. */
  text: string;
  html: string;
}

/**
 * Outgoing email, through Resend's HTTP API from the site's own domain
 * (no-reply@nhipbut.com). SMTP (SMTP_URL, a Gmail app password) is used only
 * when there is no Resend key.
 *
 * SMTP came first while the site lived on a free DuckDNS subdomain: Resend
 * delivers to strangers only from a verified domain, and that one could not
 * be verified. With nhipbut.com it can, and mail from the site's own address
 * is less likely to land in Spam than mail relayed through a personal Gmail.
 *
 * One fetch, no SDK: the API is a single POST, and a dependency for it would
 * be more code to keep current than the call itself.
 *
 * With no RESEND_API_KEY the message is written to the log instead of sent,
 * so sign-up, verification and password reset all work on a laptop with no
 * account anywhere - the link is in the API's output. In production a missing
 * key is a configuration error and is logged as one.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly key: string;
  private readonly from: string;
  private readonly production: boolean;
  private readonly smtp: Transporter | null;

  constructor(config: ConfigService) {
    const smtpUrl = config.get<string>('SMTP_URL', '');
    this.smtp = smtpUrl ? createTransport(smtpUrl) : null;
    this.key = config.get<string>('RESEND_API_KEY', '');
    // Resend's shared sender works with no domain of our own, but only to
    // the address that owns the Resend account.
    this.from = config.get<string>('MAIL_FROM', 'Nhịp Bút <onboarding@resend.dev>');
    this.production = config.get<string>('NODE_ENV') === 'production';
    if (!this.key && !this.smtp) {
      const say = this.production ? this.logger.error.bind(this.logger) : this.logger.log.bind(this.logger);
      say('Neither SMTP_URL nor RESEND_API_KEY is set: emails are written to this log, not sent');
    }
  }

  /**
   * Resend whenever it is configured, and then nothing else: falling back to
   * a personal Gmail would show readers that address. SMTP is only for a
   * server with no Resend key. Resolves false when the mail did not go out.
   */
  async send(mail: Mail): Promise<boolean> {
    if (this.key) return this.viaResend(mail);
    if (this.smtp) return this.viaSmtp(mail);
    this.logger.log(`[mail not sent] to ${mask(mail.to)}: ${mail.subject}${this.production ? '' : `\n${mail.text}`}`);
    // On a laptop the log is the inbox. In production nobody will get it.
    return !this.production;
  }

  private async viaSmtp(mail: Mail): Promise<boolean> {
    try {
      // Gmail rewrites the address to the signed-in account; the name stays.
      await this.smtp!.sendMail({ from: this.from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html });
      return true;
    } catch (err) {
      this.logger.warn(`SMTP refused mail to ${mask(mail.to)}: ${(err as Error).message}`);
      return false;
    }
  }

  private async viaResend(mail: Mail): Promise<boolean> {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json' },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ from: this.from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
      });
      if (!res.ok) {
        this.logger.warn(`Resend refused mail to ${mask(mail.to)}: ${res.status} ${(await res.text()).slice(0, 200)}`);
        return false;
      }
      return true;
    } catch (err) {
      this.logger.warn(`Resend unreachable: ${(err as Error).message}`);
      return false;
    }
  }
}

/** a***@gmail.com - enough to find it in the log, not enough to harvest. */
export function mask(email: string): string {
  const [user, domain] = email.split('@');
  return `${user.slice(0, 1)}***@${domain ?? ''}`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The sign-up code. Nothing the person typed is in it, so it cannot carry someone's message. */
export function codeMail(to: string, code: string) {
  const note = 'Mã có hiệu lực trong 30 phút. Đừng đưa mã này cho ai. Nếu bạn không đăng ký Nhịp Bút, cứ bỏ qua email này.';
  return {
    to,
    subject: `${code} là mã xác nhận Nhịp Bút`,
    text: `Chào bạn,\n\nMã xác nhận để tạo tài khoản Nhịp Bút: ${code}\n\n${note}\n\n— Nhịp Bút`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:28px;color:#2b2620"><p style="font-size:20px;font-weight:700;margin:0 0 16px">Nhịp Bút</p><p style="font-size:15px;line-height:1.6;margin:0 0 16px">Chào bạn,<br>Nhập mã này để tạo tài khoản:</p><p style="font-size:34px;font-weight:700;letter-spacing:8px;margin:0 0 16px;color:#8a6420">${code}</p><p style="font-size:12.5px;line-height:1.5;color:#6b6358;margin:0">${note}</p></div>`,
  };
}

/** One plain, readable layout for every message: a line, a button, the link spelled out. */
export function actionMail(opts: {
  to: string;
  subject: string;
  greeting: string;
  body: string;
  button: string;
  url: string;
  footnote: string;
}): Mail {
  const text = `${opts.greeting}\n\n${opts.body}\n\n${opts.url}\n\n${opts.footnote}\n\n— Nhịp Bút`;
  const html = `<!doctype html><html lang="vi"><body style="margin:0;background:#f4f1ec;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d1a16">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:10px;border:1px solid #e6e0d6">
<tr><td style="padding:28px 28px 8px;font-family:Georgia,serif;font-size:22px">Nhịp Bút</td></tr>
<tr><td style="padding:8px 28px;font-size:15px;line-height:1.6">${esc(opts.greeting)}<br><br>${esc(opts.body)}</td></tr>
<tr><td style="padding:16px 28px"><a href="${esc(opts.url)}" style="display:inline-block;background:#b8862f;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;font-size:15px">${esc(opts.button)}</a></td></tr>
<tr><td style="padding:4px 28px 8px;font-size:12.5px;color:#6b6358;line-height:1.5">Nếu nút không bấm được, mở liên kết này:<br><a href="${esc(opts.url)}" style="color:#8a6420;word-break:break-all">${esc(opts.url)}</a></td></tr>
<tr><td style="padding:12px 28px 28px;font-size:12.5px;color:#6b6358;line-height:1.5">${esc(opts.footnote)}</td></tr>
</table></td></tr></table></body></html>`;
  return { to: opts.to, subject: opts.subject, text, html };
}
