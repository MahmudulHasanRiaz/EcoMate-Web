import {
  Controller,
  Post,
  Get,
  Patch,
  Param,
  Body,
  Query,
  Req,
} from '@nestjs/common';
import { SessionsService } from './sessions.service';
import { OpenSessionDto } from './dto/open-session.dto';
import { CloseSessionDto } from './dto/close-session.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { RequiresFeature } from '@ecomate/feature-flags';

@Controller('pos/sessions')
@RequiresFeature('pos_system')
export class SessionsController {
  constructor(private readonly svc: SessionsService) {}

  @Post()
  @Roles('cashier', 'admin')
  open(@Body() dto: OpenSessionDto, @Req() req: any) {
    return this.svc.open(dto, req.user.id);
  }

  @Get('active')
  @Roles('cashier', 'admin')
  getActive(@Req() req: any, @Query('showroomId') showroomId: string) {
    return this.svc.getActive(req.user.id, showroomId);
  }

  @Patch(':id/close')
  @Roles('cashier', 'admin')
  close(
    @Param('id') id: string,
    @Body() dto: CloseSessionDto,
    @Req() req: any,
  ) {
    return this.svc.close(
      id,
      dto,
      req.user.userId ?? req.user.id,
      req.user.role,
    );
  }

  @Get(':id/orders')
  @Roles('cashier', 'admin')
  getOrders(@Param('id') id: string) {
    return this.svc.getOrders(id);
  }
}
