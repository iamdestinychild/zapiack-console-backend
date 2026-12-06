import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  CurrentStaff,
  Idempotent,
  RequirePermissions,
} from '../../common/auth/decorators';
import type { StaffPrincipal } from '../../common/auth/staff-principal';
import { PlansService } from './plans.service';
import { CatalogueService } from './catalogue.service';
import { ReasonDto } from '../../common/dto/common.dto';
import {
  AllowPlanAccessDto,
  PlanVisibilityDto,
  UpdatePlanDto,
  UpsertPlanDto,
  UpsertProductDto,
  UpsertProductPricingDto,
} from './dto/catalogue.dto';
import { ListProviderCostsDto } from './dto/list-provider-costs.dto';
import {
  ListPricingDto,
  SetMarginTargetDto,
  UpsertProviderCostDto,
} from './dto/plans.dto';

@Controller()
export class PlansController {
  constructor(
    private readonly plans: PlansService,
    private readonly catalogue: CatalogueService,
  ) {}

  @Get('plans')
  @RequirePermissions('metrics.read')
  listPlans() {
    return this.plans.listPlans();
  }

  @Post('plans')
  @RequirePermissions('plans.manage')
  @Idempotent()
  upsertPlan(
    @CurrentStaff() staff: StaffPrincipal,
    @Body() dto: UpsertPlanDto,
  ) {
    return this.catalogue.upsertPlan(staff, dto);
  }

  /** Partial edit: only the fields sent change. Needs a `reason`. */
  @Patch('plans/:id')
  @RequirePermissions('plans.manage')
  updatePlan(
    @CurrentStaff() staff: StaffPrincipal,
    @Param('id') id: string,
    @Body() dto: UpdatePlanDto,
  ) {
    return this.catalogue.updatePlan(staff, id, dto);
  }

  /** Who a private plan is open to. */
  @Get('plans/:id/access')
  @RequirePermissions('plans.manage')
  listPlanAccess(@Param('id') id: string) {
    return this.catalogue.listPlanAccess(id);
  }

  /** Lets accounts into a private plan, so they see it and can subscribe to it. */
  @Post('plans/:id/access')
  @HttpCode(200)
  @RequirePermissions('plans.manage')
  allowPlanAccess(
    @CurrentStaff() staff: StaffPrincipal,
    @Param('id') id: string,
    @Body() dto: AllowPlanAccessDto,
  ) {
    return this.catalogue.allowPlanAccess(
      staff,
      id,
      dto.accountIds,
      dto.reason,
    );
  }

  /** Takes an account out of a private plan. A POST, because it needs a written reason. */
  @Post('plans/:id/access/:accountId/remove')
  @HttpCode(200)
  @RequirePermissions('plans.manage')
  removePlanAccess(
    @CurrentStaff() staff: StaffPrincipal,
    @Param('id') id: string,
    @Param('accountId') accountId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.catalogue.removePlanAccess(staff, id, accountId, dto.reason);
  }

  /** Make a plan public (offered at signup) or private (hidden from new customers). */
  @Post('plans/:id/visibility')
  @RequirePermissions('plans.manage')
  setPlanVisibility(
    @CurrentStaff() staff: StaffPrincipal,
    @Param('id') id: string,
    @Body() dto: PlanVisibilityDto,
  ) {
    return this.catalogue.setPlanVisibility(staff, id, dto);
  }

  @Post('plans/:id/retire')
  @RequirePermissions('plans.manage')
  retirePlan(
    @CurrentStaff() staff: StaffPrincipal,
    @Param('id') id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.catalogue.setPlanActive(staff, id, false, dto.reason);
  }

  @Post('plans/:id/activate')
  @RequirePermissions('plans.manage')
  activatePlan(
    @CurrentStaff() staff: StaffPrincipal,
    @Param('id') id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.catalogue.setPlanActive(staff, id, true, dto.reason);
  }

  // ---------------------------------------------------------------- products

  @Get('products')
  @RequirePermissions('metrics.read')
  listProducts() {
    return this.catalogue.listProducts();
  }

  @Post('products')
  @RequirePermissions('plans.manage')
  @Idempotent()
  createProduct(
    @CurrentStaff() staff: StaffPrincipal,
    @Body() dto: UpsertProductDto,
  ) {
    return this.catalogue.createProduct(staff, dto);
  }

  /** The channel is immutable; changing it means a different product. */
  @Patch('products/:id')
  @RequirePermissions('plans.manage')
  updateProduct(
    @CurrentStaff() staff: StaffPrincipal,
    @Param('id') id: string,
    @Body() dto: UpsertProductDto,
  ) {
    return this.catalogue.updateProduct(staff, id, dto);
  }

  @Get('pricing')
  @RequirePermissions('metrics.read')
  listPricing(@Query() query: ListPricingDto) {
    return this.plans.listPricing(query);
  }

  @Post('pricing')
  @RequirePermissions('pricing.manage')
  @Idempotent()
  upsertPricing(
    @CurrentStaff() staff: StaffPrincipal,
    @Body() dto: UpsertProductPricingDto,
  ) {
    return this.catalogue.upsertPricing(staff, dto);
  }

  @Get('provider-costs')
  @RequirePermissions('finance.read')
  listProviderCosts(@Query() query: ListProviderCostsDto) {
    return this.plans.listProviderCosts(query);
  }

  @Post('provider-costs')
  @RequirePermissions('pricing.manage')
  @Idempotent()
  upsertProviderCost(
    @CurrentStaff() staff: StaffPrincipal,
    @Body() dto: UpsertProviderCostDto,
  ) {
    return this.plans.upsertProviderCost(staff, dto);
  }

  @Post('margin-targets')
  @RequirePermissions('pricing.manage')
  setMarginTarget(
    @CurrentStaff() staff: StaffPrincipal,
    @Body() dto: SetMarginTargetDto,
  ) {
    return this.plans.setMarginTarget(staff, dto);
  }
}
