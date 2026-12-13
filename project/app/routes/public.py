from datetime import datetime, timezone

from flask import Blueprint, render_template


public_bp = Blueprint("public", __name__)


@public_bp.context_processor
def public_context():
    return {"current_year": datetime.now(timezone.utc).year}


@public_bp.get("/")
def home():
    return render_template("public/home.html")


@public_bp.get("/about")
def about():
    return render_template("public/about.html")


@public_bp.get("/features")
def features():
    return render_template("public/features.html")


@public_bp.get("/get-started")
def get_started():
    return render_template("public/get_started.html")
