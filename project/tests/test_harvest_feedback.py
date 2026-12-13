"""Harvest quantity and actual-yield checks using synthetic records only."""

import os
import unittest
from datetime import datetime
from decimal import Decimal
from unittest.mock import patch

import dotenv

# Block credentials and all connection attempts before importing application code.
with (patch.dict(os.environ, {}, clear=True),
      patch.object(dotenv, "load_dotenv", return_value=False),
      patch("mysql.connector.connect", side_effect=AssertionError("Database forbidden")) as database,
      patch("socket.socket.connect", side_effect=AssertionError("Network forbidden")) as network,
      patch("socket.create_connection", side_effect=AssertionError("Network forbidden")) as connection):
    from app.services.harvest_service import quantity, serialize
    database.assert_not_called()
    network.assert_not_called()
    connection.assert_not_called()


class HarvestFeedbackTests(unittest.TestCase):
    def setUp(self):
        for target in ("mysql.connector.connect", "socket.socket.connect", "socket.create_connection"):
            guard = patch(target, side_effect=AssertionError("External access forbidden"))
            blocked = guard.start()
            self.addCleanup(guard.stop)
            self.addCleanup(blocked.assert_not_called)

    def test_valid_harvest_quantity(self):
        self.assertEqual(quantity("1250.375"), Decimal("1250.375"))

    def test_negative_harvest_quantity_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "nonnegative quantity"):
            quantity("-1")

    def test_actual_yield_uses_harvest_acreage(self):
        stamp = datetime(2026, 8, 15, 12)
        record = {
            "plan_id": 21, "harvested_quantity_kg": Decimal("1500"),
            "area_acres_at_harvest": Decimal("2.5"),
            "created_at": stamp, "updated_at": stamp,
        }
        result = serialize(record)
        self.assertEqual(result["actual_yield_kg_acre"], 600.0)
        self.assertEqual(result["harvested_quantity_kg"], "1500")
        self.assertEqual(result["area_acres_at_harvest"], "2.5")


if __name__ == "__main__":
    unittest.main()
