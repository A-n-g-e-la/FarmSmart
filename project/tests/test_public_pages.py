"""Anonymous public-page rendering without database or network access."""

import os
import unittest
from unittest.mock import patch

import dotenv

with (patch.dict(os.environ, {}, clear=True),
      patch.object(dotenv, "load_dotenv", return_value=False),
      patch("mysql.connector.connect", side_effect=AssertionError("Database forbidden")) as database,
      patch("socket.socket.connect", side_effect=AssertionError("Network forbidden")) as network,
      patch("socket.create_connection", side_effect=AssertionError("Network forbidden")) as connection):
    from app import create_app
    database.assert_not_called()
    network.assert_not_called()
    connection.assert_not_called()


class PublicPagesTests(unittest.TestCase):
    def setUp(self):
        for target in ("mysql.connector.connect", "socket.socket.connect", "socket.create_connection"):
            guard = patch(target, side_effect=AssertionError("External access forbidden"))
            blocked = guard.start()
            self.addCleanup(guard.stop)
            self.addCleanup(blocked.assert_not_called)
        app = create_app()
        app.config.update(TESTING=True, SECRET_KEY="synthetic-public-page-test-key")
        self.client = app.test_client()

    def page(self, path, title):
        with self.client.get(path) as response:
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.mimetype, "text/html")
            html = response.get_data(as_text=True)
        self.assertIn("<title>" + title + "</title>", html)
        return html

    def test_home_page_offers_get_started(self):
        html = self.page("/", "FarmAdvis | Maize Farming in Uasin Gishu")
        self.assertIn('id="hero-title"', html)
        self.assertIn('href="/get-started"', html)

    def test_about_page_explains_local_focus(self):
        html = self.page("/about", "FarmAdvis | About")
        self.assertIn('id="about-title"', html)
        self.assertIn("maize farming advisory platform focused on Uasin Gishu, Kenya", html)

    def test_features_page_describes_plans_and_harvests(self):
        html = self.page("/features", "FarmAdvis | Features")
        self.assertIn("Create and edit seasonal plans for your registered plots.", html)
        self.assertIn("Record and correct seasonal harvest quantity and cultivated acreage", html)
        self.assertIn("Compare application scenarios and save your preferred available option.", html)

    def test_get_started_page_offers_farmer_and_officer_accounts(self):
        html = self.page("/get-started", "FarmAdvis | Get Started")
        for path in ("/farmer/login-page", "/farmer/registration",
                     "/officer/login-page", "/officer/register-page"):
            self.assertIn('href="' + path + '"', html)
        self.assertIn("requires administrator approval before account access is enabled", html)


if __name__ == "__main__":
    unittest.main()
