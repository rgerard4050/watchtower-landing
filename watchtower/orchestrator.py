from collections import deque

from .agents import (
    ScannerAgent,
    DispatchAgent,
    WalletAgent,
    DriverAgent,
    YardAgent,
    VerificationAgent,
    PassportAgent,
    MarketplaceAgent,
    LearningAgent,
)
from .models import AuditEntry
from .compass_agents import MarketplaceRecommendationAgent, RecommendationLearningAgent


class Orchestrator:
    def __init__(self, repository, recommendation_model=None):
        self.r = repository

        self.a = {
            "scanner": ScannerAgent(repository),
            "dispatch": DispatchAgent(repository),
            "wallet": WalletAgent(repository),
            "driver": DriverAgent(repository),
            "yard": YardAgent(repository),
            "verification": VerificationAgent(repository),
            "passport": PassportAgent(repository),
            "marketplace": MarketplaceAgent(repository),
            "learning": LearningAgent(repository),
        }

        if recommendation_model is not None:
            self.a["marketplace_recommendation"] = MarketplaceRecommendationAgent(
                repository,
                recommendation_model,
            )
            self.a["recommendation_learning"] = RecommendationLearningAgent(repository)

        self.routes = {
            "scan.created": ["scanner", "learning"],
            "material.classified": ["dispatch", "learning"],
            "bounty.created": ["wallet", "learning"],

            "bounty.accepted": [
                "driver",
                "wallet",
                "learning",
            ],

            "pickup.arrived": [
                "driver",
                "learning",
            ],

            "pickup.verified": [
                "verification",
                "learning",
            ],

            "pickup.collected": [
                "learning",
            ],

            "yard.intake": [
                "yard",
                "learning",
            ],

            "yard.intake.completed": [
                "passport",
                "learning",
            ],

            "asset.created": [
                "marketplace",
                "wallet",
                "learning",
            ],

            "listing.created": ["learning"],
        }

        if recommendation_model is not None:
            self.routes["asset.recommendation.requested"] = [
                "marketplace_recommendation",
                "learning",
            ]
            self.routes["asset.recommendation.generated"] = [
                "recommendation_learning",
            ]

    def process(self, initial_event):
        q = deque([initial_event])
        done = []

        while q:
            e = q.popleft()
            route = self.routes.get(e.type, ["learning"])
            results = []

            for name in route:
                result = self.a[name].handle(e)
                results.append(result)
                q.extend(result.emitted_events)

            self.r.audit(
                AuditEntry(
                    event=e,
                    route=route,
                    results=results,
                )
            )

            done.append(e)

        return done
