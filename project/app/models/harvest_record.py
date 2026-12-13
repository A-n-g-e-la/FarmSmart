"""Small parameterized queries for one recorded harvest per seasonal plan."""


def get_record(cursor, plan_id):
    cursor.execute("SELECT * FROM agricultural_plan_harvests WHERE plan_id=%s", (plan_id,))
    return cursor.fetchone()


def owned_plan(cursor, farmer_id, plan_id):
    cursor.execute("SELECT a.plan_id, a.plot_id, a.planting_year, a.planting_season, p.area_acres "
                   "FROM agricultural_plans a JOIN farm_plots p ON p.plot_id=a.plot_id "
                   "WHERE a.plan_id=%s AND p.farmer_id=%s FOR UPDATE", (plan_id, farmer_id))
    return cursor.fetchone()
