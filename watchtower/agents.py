from uuid import uuid4

from .models import AgentResult, Event


class ScannerAgent:
    name = "scanner"

    def __init__(self, r):
        self.r = r

    def handle(self, e):
        p = e.payload
        material_id = f"mat_{uuid4().hex[:10]}"

        declared = str(p.get("declared_material", "")).lower()

        if "copper" in declared:
            category = "copper"
            confidence = 0.86
            unit_value = 2.80
        elif "cardboard" in declared:
            category = "cardboard"
            confidence = 0.82
            unit_value = 0.08
        elif "electronics" in declared:
            category = "electronics"
            confidence = 0.78
            unit_value = 0.55
        else:
            category = "mixed"
            confidence = 0.55
            unit_value = 0.10

        weight = float(p.get("estimated_weight_lb", 0))
        gross_value = round(weight * unit_value, 2)

        material = {
            "id": material_id,
            "resident_id": p.get("resident_id"),
            "address": p.get("address"),
            "latitude": p.get("latitude"),
            "longitude": p.get("longitude"),
            "photo_urls": p.get("photo_urls", []),
            "declared_material": p.get("declared_material"),
            "estimated_weight_lb": weight,
            "category": category,
            "confidence": confidence,
            "estimated_gross_value_usd": gross_value,
            "status": "classified",
        }

        self.r.mutate("materials", material_id, material)

        return AgentResult(
            agent=self.name,
            emitted_events=[
                Event(
                    type="material.classified",
                    actor_id=p.get("resident_id"),
                    entity_id=material_id,
                    payload=material,
                    causation_id=e.id,
                    correlation_id=e.correlation_id,
                )
            ],
        )


class DispatchAgent:
    name = "dispatch"

    def __init__(self, r):
        self.r = r

    def handle(self, e):
        p = e.payload
        bounty_id = f"bnt_{uuid4().hex[:10]}"

        gross = float(p.get("estimated_gross_value_usd", 0))
        reward = round(max(4.0, min(gross * 0.40, 28.0)), 2)

        bounty = {
            "id": bounty_id,
            "material_id": e.entity_id,
            "resident_id": p.get("resident_id"),
            "address": p.get("address"),
            "latitude": p.get("latitude"),
            "longitude": p.get("longitude"),
            "reward_usd": reward,
            "xp_reward": max(25, int(round(reward * 10))),
            "driver_reward_usd": 4.00,
            "assigned_driver_id": None,
            "status": "open",
        }

        self.r.mutate("bounties", bounty_id, bounty)

        return AgentResult(
            agent=self.name,
            emitted_events=[
                Event(
                    type="bounty.created",
                    entity_id=bounty_id,
                    payload=bounty,
                    causation_id=e.id,
                    correlation_id=e.correlation_id,
                )
            ],
        )


class WalletAgent:
    name = "wallet"

    def __init__(self, r):
        self.r = r

    def handle(self, e):
        p = e.payload
        resident_id = p.get("resident_id")

        if not resident_id:
            return AgentResult(agent=self.name, status="ignored")

        wallet = self.r.get("wallets", resident_id) or {
            "owner_id": resident_id,
            "available_usd": 0.0,
            "pending_usd": 0.0,
            "wtwr_balance": 0,
        }

        if e.type == "bounty.created":
            amount = float(p.get("reward_usd", 0))
            wallet["pending_usd"] = round(
                float(wallet["pending_usd"]) + amount, 2
            )
            self.r.mutate("wallets", resident_id, wallet)

        elif e.type == "bounty.accepted":
            driver_id = e.actor_id
            amount = float(p.get("driver_reward_usd", 4.0))
            driver_wallet = self.r.get("wallets", driver_id) or {
                "owner_id": driver_id,
                "available_usd": 0.0,
                "pending_usd": 0.0,
                "wtwr_balance": 0,
            }
            driver_wallet["pending_usd"] = round(
                float(driver_wallet["pending_usd"]) + amount, 2
            )
            self.r.mutate("wallets", driver_id, driver_wallet)

        elif e.type == "asset.created":
            amount = float(p.get("resident_reward_usd", 0))

            wallet["pending_usd"] = round(
                max(0.0, float(wallet["pending_usd"]) - amount), 2
            )
            wallet["available_usd"] = round(
                float(wallet["available_usd"]) + amount, 2
            )

            # Prototype WTWR issuance only.
            wallet["wtwr_balance"] = int(wallet["wtwr_balance"]) + int(
                round(amount * 100)
            )

            self.r.mutate("wallets", resident_id, wallet)

            driver_id = p.get("driver_id")
            driver_amount = float(p.get("driver_reward_usd", 0))

            if driver_id:
                driver_wallet = self.r.get("wallets", driver_id) or {
                    "owner_id": driver_id,
                    "available_usd": 0.0,
                    "pending_usd": 0.0,
                    "wtwr_balance": 0,
                }

                driver_wallet["pending_usd"] = round(
                    max(
                        0.0,
                        float(driver_wallet["pending_usd"]) - driver_amount
                    ),
                    2,
                )

                driver_wallet["available_usd"] = round(
                    float(driver_wallet["available_usd"]) + driver_amount,
                    2,
                )

                self.r.mutate("wallets", driver_id, driver_wallet)

        return AgentResult(agent=self.name)


class DriverAgent:
    name = "driver"

    def __init__(self, r):
        self.r = r

    def handle(self, e):
        bounty_id = e.entity_id
        bounty = self.r.get("bounties", bounty_id)

        if not bounty:
            return AgentResult(agent=self.name, status="not_found")

        if e.type == "bounty.accepted":
            driver_id = e.actor_id
            bounty["assigned_driver_id"] = driver_id
            bounty["status"] = "assigned"
            self.r.mutate("bounties", bounty_id, bounty)

            pickup = {
                "id": f"pku_{uuid4().hex[:10]}",
                "bounty_id": bounty_id,
                "driver_id": driver_id,
                "status": "assigned",
            }
            self.r.mutate("pickups", pickup["id"], pickup)

        elif e.type == "pickup.arrived":
            bounty["status"] = "arrived"
            bounty["arrival_latitude"] = e.payload.get("latitude")
            bounty["arrival_longitude"] = e.payload.get("longitude")
            bounty["arrival_photo_url"] = e.payload.get("photo_url")
            self.r.mutate("bounties", bounty_id, bounty)

        return AgentResult(agent=self.name)


class YardAgent:
    name = "yard"

    def __init__(self, r):
        self.r = r

    def handle(self, e):
        p = dict(e.payload)
        bounty_id = p.get("bounty_id") or e.entity_id
        bounty = self.r.get("bounties", bounty_id)

        if not bounty:
            return AgentResult(agent=self.name, status="not_found")

        yard_weight = float(p.get("yard_weight_lb", 0))
        dump_photo = p.get("dump_photo_url")

        if yard_weight <= 0 or not dump_photo:
            return AgentResult(agent=self.name, status="manual_review")

        bounty["status"] = "yard_received"
        bounty["yard_weight_lb"] = yard_weight
        self.r.mutate("bounties", bounty_id, bounty)

        p["bounty_id"] = bounty_id
        p["resident_id"] = bounty.get("resident_id")
        p["driver_id"] = bounty.get("assigned_driver_id")
        p["driver_reward_usd"] = bounty.get("driver_reward_usd", 4.0)
        p["yard_weight_lb"] = yard_weight

        return AgentResult(
            agent=self.name,
            emitted_events=[
                Event(
                    type="yard.intake.completed",
                    actor_id=e.actor_id,
                    entity_id=bounty_id,
                    payload=p,
                    causation_id=e.id,
                    correlation_id=e.correlation_id,
                )
            ],
        )


class VerificationAgent:
    name = "verification"

    def __init__(self, r):
        self.r = r

    def handle(self, e):
        similarity = float(e.payload.get("photo_similarity", 0))
        manifest_match = bool(e.payload.get("manifest_match", False))
        approved = similarity >= 0.85 and manifest_match

        if not approved:
            return AgentResult(agent=self.name, status="manual_review")

        bounty_id = e.entity_id
        bounty = self.r.get("bounties", bounty_id)

        if bounty:
            bounty["status"] = "picked_up"
            bounty["verification_score"] = similarity
            self.r.mutate("bounties", bounty_id, bounty)

        payload = dict(e.payload)
        payload["bounty_id"] = bounty_id
        payload["verification_score"] = similarity
        payload["verification_status"] = "approved"

        if bounty:
            payload["driver_id"] = bounty.get("assigned_driver_id")
            payload["driver_reward_usd"] = bounty.get("driver_reward_usd", 4.0)

        return AgentResult(
            agent=self.name,
            emitted_events=[
                Event(
                    type="pickup.collected",
                    actor_id=e.actor_id,
                    entity_id=bounty_id,
                    payload=payload,
                    causation_id=e.id,
                    correlation_id=e.correlation_id,
                )
            ],
        )


class PassportAgent:
    name = "passport"

    def __init__(self, r):
        self.r = r

    def handle(self, e):
        asset_id = f"ast_{uuid4().hex[:10]}"

        asset = {
            "id": asset_id,
            "source_bounty_id": e.payload.get("bounty_id"),
            "resident_id": e.payload.get("resident_id"),
            "driver_id": e.payload.get("driver_id"),
            "category": e.payload.get("category"),
            "verified_weight_lb": e.payload.get("yard_weight_lb"),
            "status": "approved",
            "custody": "yard",
            "resident_reward_usd": e.payload.get("resident_reward_usd", 0),
            "driver_reward_usd": e.payload.get("driver_reward_usd", 4.0),
            "estimated_gross_value_usd": e.payload.get(
                "estimated_gross_value_usd", 0
            ),
        }

        self.r.mutate("assets", asset_id, asset)

        bounty_id = asset["source_bounty_id"]
        bounty = self.r.get("bounties", bounty_id)
        if bounty:
            bounty["status"] = "completed"
            self.r.mutate("bounties", bounty_id, bounty)

        return AgentResult(
            agent=self.name,
            emitted_events=[
                Event(
                    type="asset.created",
                    actor_id=e.actor_id,
                    entity_id=asset_id,
                    payload=asset,
                    causation_id=e.id,
                    correlation_id=e.correlation_id,
                )
            ],
        )


class MarketplaceAgent:
    name = "marketplace"

    def __init__(self, r):
        self.r = r

    def handle(self, e):
        listing_id = f"lst_{uuid4().hex[:10]}"

        gross = float(e.payload.get("estimated_gross_value_usd", 0))

        listing = {
            "id": listing_id,

            # IMPORTANT:
            # e.entity_id is now the REAL asset ID.
            "asset_id": e.entity_id,

            "category": e.payload.get("category"),
            "asking_price_usd": round(gross * 1.15, 2),
            "status": "active",
        }

        self.r.mutate("listings", listing_id, listing)

        return AgentResult(
            agent=self.name,
            emitted_events=[
                Event(
                    type="listing.created",
                    entity_id=listing_id,
                    payload=listing,
                    causation_id=e.id,
                    correlation_id=e.correlation_id,
                )
            ],
        )


class LearningAgent:
    name = "learning"

    def __init__(self, r):
        self.r = r

    def handle(self, e):
        self.r.append(
            "learning_signals",
            {
                "event_type": e.type,
                "entity_id": e.entity_id,
                "correlation_id": e.correlation_id,
            },
        )

        return AgentResult(agent=self.name)
