import { Controller, Get, Query } from '@nestjs/common';
import { UsageService } from './usage.service';

@Controller('usage')
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @Get('account')
  account() {
    return this.usage.account({ force: false });
  }

  @Get()
  summary(@Query('from') from?: string, @Query('to') to?: string) {
    return this.usage.summary(from, to);
  }
}
