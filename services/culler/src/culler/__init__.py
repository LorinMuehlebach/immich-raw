"""Immich culler: stacks similar photos and picks the best one."""

from importlib.metadata import PackageNotFoundError, version

try:
    # The culler's own version, from pyproject.toml (bump it with every change to the culler,
    # see the README's "Version"). Released images are tagged with it.
    __version__ = version("immich-culler")
except PackageNotFoundError:  # run from the source tree without installing
    __version__ = "dev"
