"""USSD advice navigation with supplied plots and isolated plan reads."""

import os
import unittest
from unittest.mock import patch

import dotenv

with (patch.dict(os.environ, {}, clear=True),
      patch.object(dotenv, "load_dotenv", return_value=False),
      patch("mysql.connector.connect", side_effect=AssertionError("Database forbidden")) as database,
      patch("socket.socket.connect", side_effect=AssertionError("Network forbidden")) as network,
      patch("socket.create_connection", side_effect=AssertionError("Network forbidden")) as connection):
    from app.services.ussd_advice_service import _render
    database.assert_not_called()
    network.assert_not_called()
    connection.assert_not_called()


class UssdPlanAdviceTests(unittest.TestCase):
    def setUp(self):
        for target in ("mysql.connector.connect", "socket.socket.connect", "socket.create_connection"):
            guard = patch(target, side_effect=AssertionError("External access forbidden"))
            blocked = guard.start()
            self.addCleanup(guard.stop)
            self.addCleanup(blocked.assert_not_called)
        self.plots = [{"plot_id": 11, "plot_name": "Test plot", "area_acres": "2"}]
        self.plot_menu = "CON FarmAdvis\nPlots (acres)\n1. Test plot (2 acres)\n0. Exit"

    def test_available_scenario_comparison_is_displayed(self):
        plan = {"plan_id": 21, "planting_year": 2026, "planting_season": "long_rains"}
        scenario = {
            "scenario_id": "baseline", "scaling_percentage": 100,
            "status": "available", "predicted_yield_kg_acre": 1800, "roi_percent": 50,
        }
        history = {
            3: self.plot_menu,
            4: "CON FarmAdvis\nSelect season\n1. Long Rains 2026\n0. Exit",
        }
        with (patch("app.services.ussd_advice_service.plans.list_plans", return_value=[plan]) as listing,
              patch("app.services.ussd_advice_service.plans.compare_saved_plan",
                    return_value={"scenarios": [scenario]}) as comparison):
            response = _render(7, ["1", "1", "1"], history, plot_records=self.plots)
        listing.assert_called_once_with(7, 11)
        comparison.assert_called_once_with(7, 21)
        self.assertEqual(response, "CON FarmAdvis\nRate   Yield    ROI\n       kg/acre\n"
                                  "1. 100% 1800  +50%\n6.Saved 0.Exit")
        self.assertLessEqual(len(response), 160)

    def test_no_seasonal_plans_directs_farmer_to_portal(self):
        with patch("app.services.ussd_advice_service.plans.list_plans", return_value=[]) as listing:
            response = _render(7, ["1", "1"], {3: self.plot_menu}, plot_records=self.plots)
        listing.assert_called_once_with(7, 11)
        self.assertEqual(response, "END FarmAdvis\nNo seasonal plans. Use the farmer portal.")


if __name__ == "__main__":
    unittest.main()
