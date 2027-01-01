import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { SyncService } from './sync.service';

@Controller('sync')
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Post('push')
  push(@Body() body: unknown) {
    return this.syncService.push(body);
  }

  @Get('pull')
  pull(@Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.syncService.pull(
      cursor === undefined ? 0 : Number(cursor),
      limit === undefined ? 100 : Number(limit),
    );
  }
}
