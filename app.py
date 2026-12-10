
import os
import json
import logging

import requests
from flask import Flask, render_template, request, jsonify
from openai import OpenAI
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 25 * 1024 * 1024

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
KAKAO_REST_API_KEY = os.getenv("KAKAO_REST_API_KEY")

client = OpenAI(api_key=OPENAI_API_KEY) if OPENAI_API_KEY else None


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/health")
def health():
    return jsonify({"status": "ok"})


# 1. 음성 파일을 텍스트로 변환
@app.route("/api/transcribe", methods=["POST"])
def transcribe():
    if not client:
        return jsonify({"error": "OpenAI API 키가 설정되지 않았습니다."}), 500

    if "audio" not in request.files:
        return jsonify({"error": "음성 파일이 없습니다."}), 400

    audio = request.files["audio"]

    if not audio.filename:
        return jsonify({"error": "녹음 파일이 비어 있습니다."}), 400

    try:
        result = client.audio.transcriptions.create(
            model="gpt-transcribe",
            file=(
                audio.filename,
                audio.stream,
                audio.mimetype or "audio/webm"
            ),
            language="ko",
            prompt="한국어 음성입니다. 한국의 지명, 도로명, 상호명과 목적지를 정확하게 인식하세요."
        )

        text = result.text.strip()

        if not text:
            return jsonify({
                "error": "음성을 인식하지 못했습니다. 다시 말씀해 주세요."
            }), 422

        return jsonify({"text": text})

    except Exception:
        logger.exception("음성 인식 오류")
        return jsonify({
            "error": "음성 인식에 실패했습니다. 다시 시도해 주세요."
        }), 500


# 2. GPT를 이용한 목적지 추출
@app.route("/api/extract", methods=["POST"])
def extract_destination():
    if not client:
        return jsonify({"error": "OpenAI API 키가 설정되지 않았습니다."}), 500

    data = request.get_json(silent=True) or {}
    user_text = data.get("text", "").strip()

    if not user_text:
        return jsonify({"error": "인식된 문장이 없습니다."}), 400

    try:
        response = client.chat.completions.create(
            model="gpt-4.1-mini",
            response_format={"type": "json_object"},
            messages=[
                {
                    "role": "system",
                    "content": """
                    당신은 한국어 음성 내비게이션 목적지 추출 AI입니다.
                    사용자 문장에서 실제 검색할 장소명을 추출하세요.

                    예:
                    '강남역으로 가자'
                    -> {"destination": "강남역", "search_query": "강남역"}

                    '인천공항 제1터미널로 안내해 줘'
                    -> {"destination": "인천공항 제1터미널",
                        "search_query": "인천공항 제1터미널"}

                    목적지가 불명확하면 destination과 search_query를
                    빈 문자열로 반환하세요.

                    JSON 형식만 출력하세요.
                    """
                },
                {
                    "role": "user",
                    "content": user_text
                }
            ],
            temperature=0
        )

        content = response.choices[0].message.content
        result = json.loads(content)

        destination = str(result.get("destination", "")).strip()
        query = str(result.get("search_query", "")).strip()

        if not destination or not query:
            return jsonify({
                "error": "목적지를 확인할 수 없습니다. 목적지를 다시 말씀해 주세요."
            }), 422

        return jsonify({
            "destination": destination,
            "search_query": query
        })

    except Exception:
        logger.exception("목적지 추출 오류")
        return jsonify({
            "error": "목적지 분석에 실패했습니다."
        }), 500


# 3. Kakao Local API 장소 검색
@app.route("/api/search", methods=["POST"])
def search_place():
    if not KAKAO_REST_API_KEY:
        return jsonify({"error": "Kakao API 키가 설정되지 않았습니다."}), 500

    data = request.get_json(silent=True) or {}
    query = data.get("query", "").strip()

    if not query or len(query) > 100:
        return jsonify({"error": "검색어를 확인해 주세요."}), 400

    try:
        response = requests.get(
            "https://dapi.kakao.com/v2/local/search/keyword.json",
            headers={
                "Authorization": f"KakaoAK {KAKAO_REST_API_KEY}"
            },
            params={
                "query": query,
                "size": 10
            },
            timeout=10
        )

        response.raise_for_status()
        result = response.json()

        places = []

        for item in result.get("documents", []):
            places.append({
                "name": item.get("place_name"),
                "address": (
                    item.get("road_address_name")
                    or item.get("address_name")
                ),
                "phone": item.get("phone"),
                "category": item.get("category_name"),
                "longitude": item.get("x"),
                "latitude": item.get("y"),
                "kakao_url": item.get("place_url")
            })

        return jsonify({
            "places": places,
            "total": len(places)
        })

    except requests.RequestException:
        logger.exception("Kakao API 오류")
        return jsonify({
            "error": "장소 검색 서비스에 연결할 수 없습니다."
        }), 502


@app.errorhandler(413)
def file_too_large(error):
    return jsonify({"error": "음성 파일은 25MB 이하로 녹음해 주세요."}), 413


if __name__ == "__main__":
    app.run(
        host="0.0.0.0",
        port=int(os.getenv("PORT", 5000)),
        debug=False
    )
