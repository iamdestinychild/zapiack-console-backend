import { Module } from '@nestjs/common';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';
import { CatalogueService } from './catalogue.service';
import { TemplateReviewClient } from '../../integrations/api-core/template-review.client';

@Module({
  controllers: [PlansController],
  providers: [PlansService, CatalogueService, TemplateReviewClient],
  exports: [PlansService, CatalogueService],
})
export class PlansModule {}
