-- Additive, manual migration. Apply only after separate database approval.
-- Requires agricultural_plans.sql. Existing tables and records are unchanged.
CREATE TABLE agricultural_plan_harvests (
    plan_id BIGINT UNSIGNED NOT NULL,
    harvested_quantity_kg DECIMAL(12,3) NOT NULL,
    area_acres_at_harvest DECIMAL(12,6) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (plan_id),
    CONSTRAINT fk_harvest_plan FOREIGN KEY (plan_id) REFERENCES agricultural_plans(plan_id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT chk_harvest_quantity CHECK (harvested_quantity_kg >= 0),
    CONSTRAINT chk_harvest_acreage CHECK (area_acres_at_harvest > 0)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
