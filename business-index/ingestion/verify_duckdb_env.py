import argparse
import duckdb


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Verify DuckDB core extensions (httpfs, spatial) and smoke checks."
    )
    parser.add_argument(
        "--parquet-url",
        default="",
        help="Optional HTTPS Parquet URL to smoke-test with read_parquet.",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    con = duckdb.connect(database=":memory:")

    try:
        con.execute("SET allow_unsigned_extensions = false;")

        for ext in ("httpfs", "spatial"):
            con.execute(f"INSTALL {ext} FROM core;")
            con.execute(f"LOAD {ext};")

        version_row = con.execute("SELECT version();").fetchone()
        point_row = con.execute(
            "SELECT ST_AsText(ST_Point(-82.14, 29.19));"
        ).fetchone()
        ext_rows = con.execute(
            """
            SELECT extension_name, installed, loaded, installed_from
            FROM duckdb_extensions()
            WHERE extension_name IN ('httpfs', 'spatial')
            ORDER BY extension_name;
            """
        ).fetchall()

        print(f"DuckDB version: {version_row[0]}")
        print(f"Spatial smoke check: {point_row[0]}")
        for name, installed, loaded, source in ext_rows:
            print(
                f"Extension {name}: installed={installed}, loaded={loaded}, from={source}"
            )

        if args.parquet_url:
            count_row = con.execute(
                "SELECT COUNT(*) FROM read_parquet(?);", [args.parquet_url]
            ).fetchone()
            print(f"Parquet row count ({args.parquet_url}): {count_row[0]}")
    finally:
        con.close()


if __name__ == "__main__":
    main()
