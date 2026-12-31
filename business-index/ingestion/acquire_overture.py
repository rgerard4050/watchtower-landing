"""Historical metadata constants only. The Overture downloader has been retired."""
RELEASE = "2026-11-18.0"
STAC = f"https://stac.overturemaps.org/{RELEASE}/places/place/collection.json"
ATTRIBUTION = "https://docs.overturemaps.org/attribution/"
ASSET_PREFIX = (
    f"https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/"
    f"release/{RELEASE}/theme=places/type=place/"
)
# Geographic sampling frame [-west, south, -east, north], not city limits.
OCALA = (-82.23, 29.10, -82.05, 29.25)


def overlaps(first, second):
    return (first[0] <= second[2] and first[2] >= second[0]
            and first[1] <= second[3] and first[3] >= second[1])


def acquire(*args, **kwargs):
    raise ValueError('Marion DBPR and Sunbiz only. Use a prefiltered input with marion_import.py.')


if __name__ == "__main__":
    raise SystemExit('Marion DBPR and Sunbiz only. Use a prefiltered input with marion_import.py.')
