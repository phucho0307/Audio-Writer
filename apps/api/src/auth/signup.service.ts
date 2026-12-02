import { BadRequestException, HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { User } from '@prisma/client';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { codeMail, MailService } from '../mail/mail.service';
import { RedisService } from '../redis/redis.service';
import { AuthService, type PreparedSignup } from './auth.service';

const TTL_S = 30 * 60;
const MAX_TRIES = 5;
/** Codes to one address per hour, so the form cannot be used to spam someone. */
const PER_EMAIL_HOUR = 5;
/** Codes asked for from one network per day, so it cannot drain the mail allowance. */
const PER_IP_DAY = 20;

type Pending = PreparedSignup & { codeHash: string };

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Email sign-up in two steps: a form, then the 6-digit code we mailed.
 *
 * No account exists until the code comes back, so a made-up address, or
 * somebody else's, never becomes an account. A waiting sign-up lives in Redis
 * for half an hour and then disappears.
 *
 * The browser holds a random ticket and the code only works with it. Keyed by
 * email instead, an attacker could start a second sign-up for an address right
 * after its owner did: the owner would type the newer code and get an account
 * with the attacker's password on it.
 */
@Injectable()
export class SignupService {
  constructor(
    private readonly auth: AuthService,
    private readonly redis: RedisService,
    private readonly mail: MailService,
  ) {}

  async start(input: { email: string; password: string; displayName: string }, ip: string) {
    const prepared = await this.auth.prepareSignup(input);
    const ticket = randomBytes(24).toString('base64url');
    await this.sendCode(ticket, prepared, ip);
    return { ticket, email: prepared.email };
  }

  async resend(ticket: string, ip: string): Promise<{ ok: true }> {
    const raw = await this.redis.client.get(this.key(ticket));
    if (!raw) throw expired();
    const { email, displayName, passwordHash } = JSON.parse(raw) as Pending;
    await this.sendCode(ticket, { email, displayName, passwordHash }, ip);
    return { ok: true };
  }

  async confirm(ticket: string, code: string): Promise<User> {
    const key = this.key(ticket);
    const raw = await this.redis.client.get(key);
    if (!raw) throw expired();
    const pending = JSON.parse(raw) as Pending;

    // Counted before the code is looked at, so parallel guesses all count.
    const tries = await this.redis.incrementWindow(`${key}:tries`, TTL_S);
    if (tries > MAX_TRIES) {
      await this.redis.client.del(key);
      throw new HttpException(
        { code: 'SIGNUP_EXPIRED', message: 'Nhập sai mã quá nhiều lần. Hãy đăng ký lại.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (sha(`${ticket}:${code}`) !== pending.codeHash) {
      throw new BadRequestException({ code: 'CODE_WRONG', message: 'Mã chưa đúng. Xem lại email mới nhất nhé.' });
    }
    // Taken, not read: two confirms at once make one account.
    if (!(await this.redis.client.getdel(key))) throw expired();
    return this.auth.createAccount(pending);
  }

  private key(ticket: string): string {
    return `signup:${sha(ticket)}`;
  }

  private async sendCode(ticket: string, p: PreparedSignup, ip: string): Promise<void> {
    const [byEmail, byIp] = await Promise.all([
      this.redis.incrementWindow(`signupmail:email:${p.email}`, 3600),
      this.redis.incrementWindow(`signupmail:ip:${ip}`, 24 * 3600),
    ]);
    if (byEmail > PER_EMAIL_HOUR || byIp > PER_IP_DAY) {
      throw new HttpException(
        { code: 'MAIL_LIMIT', message: 'Đã gửi nhiều mã rồi. Xem cả mục Spam, hoặc thử lại sau.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const pending: Pending = { ...p, codeHash: sha(`${ticket}:${code}`) };
    await this.redis.client.set(this.key(ticket), JSON.stringify(pending), 'EX', TTL_S);
    await this.redis.client.del(`${this.key(ticket)}:tries`);
    if (!(await this.mail.send(codeMail(p.email, code)))) {
      throw new ServiceUnavailableException({
        code: 'MAIL_FAILED',
        message: 'Chưa gửi được mã. Kiểm tra lại email, hoặc thử lại sau ít phút.',
      });
    }
  }
}

function expired(): BadRequestException {
  return new BadRequestException({ code: 'SIGNUP_EXPIRED', message: 'Mã đã hết hạn. Hãy đăng ký lại.' });
}
