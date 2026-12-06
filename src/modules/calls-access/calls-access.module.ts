import { Module } from '@nestjs/common';
import { TemplateReviewClient } from '../../integrations/api-core/template-review.client';
import { CallsAccessController } from './calls-access.controller';
import { CallsAccessService } from './calls-access.service';

@Module({
  controllers: [CallsAccessController],
  providers: [CallsAccessService, TemplateReviewClient],
})
export class CallsAccessModule {}
