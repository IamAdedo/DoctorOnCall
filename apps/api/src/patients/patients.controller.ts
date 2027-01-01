import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { PatientsService } from './patients.service';

@Controller('patients')
export class PatientsController {
  constructor(private readonly patientsService: PatientsService) {}

  @Post()
  create(@Body() body: unknown) {
    return this.patientsService.create(body);
  }

  @Get()
  search(@Query('search') search?: string) {
    return this.patientsService.search(search ?? '');
  }

  @Get(':id')
  getById(@Param('id') id: string) {
    return this.patientsService.getById(id);
  }
}
