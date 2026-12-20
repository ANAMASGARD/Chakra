import os
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path

import psycopg
from dotenv import load_dotenv
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

ROOT = Path(__file__).parent
load_dotenv(ROOT / ".env.local")


@lru_cache
def pool():
    return ConnectionPool(
        os.environ["DATABASE_URL"],
        open=True,
        min_size=0,
        max_size=6,
        kwargs={
            "row_factory": dict_row,
            "prepare_threshold": None,
            "connect_timeout": 8,
        },
        timeout=12,
        check=ConnectionPool.check_connection,
    )


@contextmanager
def transaction():
    with pool().connection() as db, db.transaction():
        db.execute("SET LOCAL search_path = chakra, public")
        yield db


if __name__ == "__main__":
    with psycopg.connect(
        os.getenv("DATABASE_URL_UNPOOLED") or os.environ["DATABASE_URL"]
    ) as db:
        db.execute((ROOT / "schema.sql").read_text())
    print("Chakra interview schema ready.")
