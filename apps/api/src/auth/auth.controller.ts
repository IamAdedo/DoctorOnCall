import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Public } from './auth.decorators';
import { AuthService } from './auth.service';

@Public()
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('otp/request')
  @HttpCode(201)
  async requestOtp(@Body() body: unknown) {
    const result = await this.authService.requestOtp(body);
    // The plaintext code is exposed only outside production (local dev + tests);
    // in production it travels exclusively via the SMS/WhatsApp delivery layer.
    if (process.env.NODE_ENV === 'production') {
      return { phone: result.phone, expiresInSeconds: result.expiresInSeconds };
    }
    return {
      phone: result.phone,
      expiresInSeconds: result.expiresInSeconds,
      devCode: result.code,
    };
  }

  @Post('otp/verify')
  @HttpCode(200)
  verifyOtp(@Body() body: unknown) {
    return this.authService.verifyOtp(body);
  }

  @Post('login')
  @HttpCode(200)
  staffLogin(@Body() body: unknown) {
    return this.authService.staffLogin(body);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() body: unknown) {
    return this.authService.refresh(body);
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Body() body: unknown): Promise<void> {
    return this.authService.logout(body);
  }
}
