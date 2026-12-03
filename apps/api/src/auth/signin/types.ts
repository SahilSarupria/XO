import type { VerifiedLogin } from '../session/id-token-verifier.js';
import type { SessionResponse } from '../session/service.js';

/** The one place an identity some method has verified becomes an XO session: `SessionAuthService.completeLogin`. */
export interface LoginCompleter {
  completeLogin(login: VerifiedLogin, options?: { readonly provision?: boolean }): Promise<SessionResponse>;
}
