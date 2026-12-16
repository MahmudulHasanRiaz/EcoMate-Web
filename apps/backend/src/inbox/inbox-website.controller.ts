import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
} from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { InboxWebsiteService } from './inbox-website.service';
import { WebsiteMessageDto, WebsiteSessionDto } from './dto/inbox.dto';

/**
 * Public website-chat API (shared contract). @Public() skips admin auth,
 * licence and permission guards; the service itself enforces the
 * `inbox_website_chat` micro + websiteChatEnabled setting and the
 * visitor token (header `x-visitor-token`, query `token` fallback for
 * simple clients). Rate limiting rides the global rate-limit module.
 */
@Public()
@Controller('inbox/website')
export class InboxWebsiteController {
  constructor(private readonly website: InboxWebsiteService) {}

  /** Widget bootstrap probe: {enabled, greetingMessage}. */
  @Get('config')
  config() {
    return this.website.config();
  }

  @Post('session')
  createSession(@Body() dto: WebsiteSessionDto) {
    return this.website.createSession(dto);
  }

  @Get('messages')
  listMessages(
    @Headers('x-visitor-token') headerToken?: string,
    @Headers('authorization') authorization?: string,
    @Query('token') queryToken?: string,
    @Query('before') before?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.website.listMessages(
      visitorToken(headerToken, authorization, queryToken),
      before || cursor,
      limit,
    );
  }

  @Post('messages')
  postMessage(
    @Body() dto: WebsiteMessageDto,
    @Headers('x-visitor-token') headerToken?: string,
    @Headers('authorization') authorization?: string,
    @Query('token') queryToken?: string,
  ) {
    return this.website.postMessage(
      visitorToken(headerToken, authorization, queryToken),
      dto,
    );
  }
}

/** WS-D sends the visitor token as BOTH x-visitor-token and
 *  Authorization: Bearer; honour either (header wins). */
function visitorToken(
  headerToken?: string,
  authorization?: string,
  queryToken?: string,
): string {
  if (headerToken) return headerToken;
  if (authorization?.startsWith('Bearer ')) return authorization.slice(7);
  return queryToken || '';
}
