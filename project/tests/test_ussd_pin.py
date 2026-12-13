"""Real PIN hashing and verification using a synthetic pepper and farmer ID."""

import base64
import json
import os
import unittest
from unittest.mock import patch

import dotenv
from flask import Flask

with (patch.dict(os.environ, {}, clear=True),
      patch.object(dotenv, "load_dotenv", return_value=False),
      patch("mysql.connector.connect", side_effect=AssertionError("Database forbidden")) as database,
      patch("socket.socket.connect", side_effect=AssertionError("Network forbidden")) as network,
      patch("socket.create_connection", side_effect=AssertionError("Network forbidden")) as connection):
    from app.services.ussd_pin_service import hash_ussd_pin, verify_ussd_pin, UssdPinValidationError
    database.assert_not_called()
    network.assert_not_called()
    connection.assert_not_called()


class UssdPinTests(unittest.TestCase):
    def setUp(self):
        for target in ("mysql.connector.connect", "socket.socket.connect", "socket.create_connection"):
            guard = patch(target, side_effect=AssertionError("External access forbidden"))
            blocked = guard.start()
            self.addCleanup(guard.stop)
            self.addCleanup(blocked.assert_not_called)
        app = Flask(__name__)
        app.config.update(
            SECRET_KEY="synthetic-pin-test-key",
            USSD_PIN_PEPPERS=json.dumps({"1": base64.b64encode(b"p" * 32).decode("ascii")}),
            USSD_PIN_CURRENT_KEY_VERSION=1,
        )
        context = app.app_context()
        context.push()
        self.addCleanup(context.pop)
        self.credential = hash_ussd_pin(7, "4826")

    def test_correct_pin_is_verified(self):
        self.assertTrue(verify_ussd_pin(7, "4826", **self.credential))

    def test_incorrect_pin_is_rejected(self):
        self.assertFalse(verify_ussd_pin(7, "4827", **self.credential))

    def test_invalid_pin_formats_are_rejected(self):
        for pin in ("123", "12345", "12a4", " 1234", "１２３４", 1234, None):
            with self.subTest(pin=pin):
                self.assertFalse(verify_ussd_pin(7, pin, **self.credential))
                with self.assertRaisesRegex(UssdPinValidationError, "exactly four ASCII digits"):
                    hash_ussd_pin(7, pin)


if __name__ == "__main__":
    unittest.main()
