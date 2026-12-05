from pathlib import Path
import tomllib


def test_package_discovery_includes_application_and_excludes_migrations():
    project_file = Path(__file__).parents[1] / "pyproject.toml"
    project = tomllib.loads(project_file.read_text(encoding="utf-8"))
    packages = project["tool"]["setuptools"]["packages"]["find"]

    assert packages["include"] == ["app*"]
