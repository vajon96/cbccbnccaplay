"""Initialize BNCC AI schema and seed verified baseline knowledge."""

from app.database.connection import db_transaction, init_database
from app.knowledge.sources import seed_verified_bncc_knowledge


def bootstrap_database() -> int:
    init_database()
    with db_transaction() as db:
        return seed_verified_bncc_knowledge(db)


if __name__ == "__main__":
    inserted = bootstrap_database()
    print(f"Database ready. Seeded {inserted} verified baseline knowledge items.")
