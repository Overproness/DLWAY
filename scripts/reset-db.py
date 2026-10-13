#!/usr/bin/env python3
# clear-db.py

import os
import sys
from pathlib import Path

def load_env_local():
    env_file = Path(".env.local")
    if not env_file.exists():
        print(".env.local not found")
        sys.exit(1)

    for line in env_file.read_text().splitlines():
        line = line.strip()
        if line.startswith("MONGODB_URI="):
            value = line[len("MONGODB_URI="):]
            return value.strip('"').strip("'")

    print("MONGODB_URI not found in .env.local")
    sys.exit(1)

def main():
    try:
        from pymongo import MongoClient
    except ImportError:
        print("pymongo not installed. Run: pip install pymongo")
        sys.exit(1)

    uri = load_env_local()

    print("This will drop ALL collections in your database.")
    confirm = "yes"

    client = MongoClient(uri)
    
    # Extract db name from URI, fallback to "test"
    db_name = uri.split("/")[-1].split("?")[0] or "test"
    db = client[db_name]

    collections = db.list_collection_names()
    if not collections:
        print("No collections found.")
        sys.exit(0)

    print(f"Dropping {len(collections)} collections...")
    for col in collections:
        db.drop_collection(col)
        print(f"   Dropped: {col}")

    print(f"Done. Dropped {len(collections)} collections.")
    client.close()

if __name__ == "__main__":
    main()