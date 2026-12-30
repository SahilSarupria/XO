"""xo-app's checks against the cases every XO SDK agrees on (sdks/app/conformance), and its client against a fake XO."""

import json
import os
import re
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import xo_app  # noqa: E402

CASES = os.path.join(os.path.dirname(__file__), "..", "..", "conformance", "cases.json")


class Conformance(unittest.TestCase):
    def test_every_case(self):
        with open(CASES, encoding="utf-8") as f:
            doc = json.load(f)
        self.assertGreaterEqual(len(doc["cases"]), 20)
        for c in doc["cases"]:
            with self.subTest(c["name"]):
                got = xo_app.check_manifest(c["manifest"])
                if not c["problems"]:
                    self.assertEqual(got, [])
                for p in c["problems"]:
                    self.assertTrue(any(re.search(p, g) for g in got), f"/{p}/ in {got}")

    def test_slug_and_ids(self):
        self.assertEqual(xo_app.application_slug("Loyalty Hub 2"), "loyalty_hub")
        self.assertEqual(xo_app.application_slug("---"), "app")
        self.assertEqual(
            xo_app.own_contract_id("loyalty_hub", {"family": "records", "object": "points", "verb": "award"}),
            "records.loyalty_hub_points.award",
        )

    def test_catalogue_is_bundled(self):
        cat = xo_app.catalogue()
        self.assertEqual(cat["format"], "xo.app-sdk-catalogue/1")
        self.assertTrue(any(c["id"] == "records.record.create" for c in cat["contracts"]))

    def test_a_manifest_that_is_not_one(self):
        self.assertIn('"format" is "xo.application/1"', xo_app.check_manifest({"operations": []}))


class FakeXo(BaseHTTPRequestHandler):
    seen = []

    def log_message(self, *args):
        pass

    def _answer(self, status, body):
        raw = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        FakeXo.seen.append(("GET", self.path, self.headers.get("authorization"), None))
        self._answer(200, {"application": {"name": "Loyalty Hub", "contracts": [{"name": "award_points", "review": "accepted"}]}, "decisions": []})

    def do_POST(self):
        n = int(self.headers.get("content-length") or 0)
        body = json.loads(self.rfile.read(n).decode("utf-8")) if n else None
        FakeXo.seen.append(("POST", self.path, self.headers.get("authorization"), body))
        if self.path == "/apps/v1/events":
            return self._answer(400, {"error": {"code": "XO_INVALID_ARGUMENT", "message": "not declared"}})
        if self.path == "/apps/v1/changed":
            return self._answer(202, {"changed": False, "note": "nothing changed"})
        self._answer(200, {"ok": True, "body": body})


class Client(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(("127.0.0.1", 0), FakeXo)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}/"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def test_the_key_is_an_applications(self):
        with self.assertRaises(ValueError):
            xo_app.XoAppClient(self.base, "xo_live_person_key")

    def test_calls_and_errors(self):
        FakeXo.seen.clear()
        # no proxy for the fake XO on this machine
        import urllib.request

        xo = xo_app.XoAppClient(self.base, "xoapp.ws.app_000000000000000000000000.k", opener=urllib.request.build_opener(urllib.request.ProxyHandler({})))
        me = xo.me()
        self.assertEqual(me["application"]["contracts"][0]["review"], "accepted")
        self.assertEqual(xo.decide("decisions.x.decide", {"days": 3})["body"], {"decision": "decisions.x.decide", "facts": {"days": 3}})
        self.assertEqual(xo.decide_all(["a", "b"], {"k": True})["body"]["decisions"], ["a", "b"])
        self.assertEqual(xo.outcomes([{"decisionId": "xa.1", "outcome": "confirmed"}])["body"]["outcomes"][0]["outcome"], "confirmed")
        self.assertFalse(xo.changed()["changed"])
        with self.assertRaises(xo_app.XoAppError) as e:
            xo.event("member.changed", id="evt-1", data={"member_no": "M-1"})
        self.assertEqual((e.exception.status, e.exception.code, e.exception.message), (400, "XO_INVALID_ARGUMENT", "not declared"))
        self.assertTrue(all(s[2] == "Bearer xoapp.ws.app_000000000000000000000000.k" for s in FakeXo.seen))
        self.assertEqual(FakeXo.seen[-1][3], {"event": "member.changed", "id": "evt-1", "data": {"member_no": "M-1"}})
        self.assertEqual([s[1] for s in FakeXo.seen][:2], ["/apps/v1/me", "/apps/v1/decide"])


if __name__ == "__main__":
    unittest.main()
