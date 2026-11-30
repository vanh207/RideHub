from pathlib import Path

ENV_EXAMPLE = Path(__file__).resolve().parents[1] / ".env.example"


def _read_values() -> dict[str, str]:
    values: dict[str, str] = {}
    for line in ENV_EXAMPLE.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip()
    return values


def test_env_example_uses_placeholders_for_public_config() -> None:
    values = _read_values()

    assert values["FIREBASE_WEB_API_KEY"].startswith("your_")
    assert not values["FIREBASE_WEB_API_KEY"].startswith("AIza")
    assert "@example.com" in values["KYC_PRIVACY_CONTACT_EMAIL"]
    assert values["KYC_LEGAL_REVIEWER"] == "Your Legal Reviewer"
