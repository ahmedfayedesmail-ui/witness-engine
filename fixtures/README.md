# WITNESS fixtures

The `reentry-app` fixture is a deliberately small application with a user-flow defect: after opening the dashboard and returning home, the original safe navigation target disappears from the session. WITNESS v0.4 should surface this through the safe-navigation re-entry probe as `JOURNEY-001`.

Run it with a local Node server, then scan it with Playwright installed.
