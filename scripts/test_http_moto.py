"""Test-only HTTP adapter for exercising the real Lambda handler with Moto.

Never expose this publicly or use it as a production server.
"""
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlsplit

import boto3
from moto import mock_aws

from backend.handler import lambda_handler


class Handler(BaseHTTPRequestHandler):
    def dispatch(self):
        url = urlsplit(self.path)
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode() if length else None
        event = {
            "rawPath": url.path,
            "requestContext": {"http": {"method": self.command}},
            "queryStringParameters": {k: v[0] for k, v in parse_qs(url.query).items()},
            "headers": dict(self.headers),
            "body": body,
        }
        response = lambda_handler(event, None)
        self.send_response(response["statusCode"])
        for name, value in response["headers"].items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(response["body"].encode())

    do_GET = dispatch
    do_POST = dispatch


def main():
    os.environ["FOGROTATE_TABLE"] = "fogrotate-test"
    os.environ["AWS_DEFAULT_REGION"] = "ap-south-1"
    os.environ.pop("FOGROTATE_DYNAMODB_ENDPOINT", None)
    with mock_aws():
        client = boto3.client("dynamodb")
        client.create_table(
            TableName="fogrotate-test",
            KeySchema=[{"AttributeName":"pk","KeyType":"HASH"},{"AttributeName":"sk","KeyType":"RANGE"}],
            AttributeDefinitions=[{"AttributeName":"pk","AttributeType":"S"},{"AttributeName":"sk","AttributeType":"S"}],
            BillingMode="PAY_PER_REQUEST",
        )
        HTTPServer(("127.0.0.1", 3000), Handler).serve_forever()


if __name__ == "__main__":
    main()
