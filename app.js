
const recordBtn = document.getElementById("recordBtn");
const statusBox = document.getElementById("status");
const transcriptBox = document.getElementById("transcript");
const resultsBox = document.getElementById("results");
const micGuide = document.getElementById("micGuide");

let recorder = null;
let audioChunks = [];
let recording = false;

function setStatus(message) {
    statusBox.textContent = message;
}

function setLoading(message) {
    setStatus(message);
    resultsBox.innerHTML =
        `<p class="empty">${message}</p>`;
}

// 마이크 버튼
recordBtn.addEventListener("click", async () => {
    if (recording) {
        recorder.stop();
        return;
    }

    await startRecording();
});

// 녹음 시작
async function startRecording() {
    try {
        if (!navigator.mediaDevices?.getUserMedia ||
            !window.MediaRecorder) {
            throw new Error("이 브라우저는 음성 녹음을 지원하지 않습니다.");
        }

        const stream = await navigator.mediaDevices.getUserMedia({
            audio: true
        });

        const mimeType = [
            "audio/webm;codecs=opus",
            "audio/mp4",
            "audio/webm"
        ].find(type => MediaRecorder.isTypeSupported(type));

        recorder = mimeType
            ? new MediaRecorder(stream, { mimeType })
            : new MediaRecorder(stream);

        audioChunks = [];

        recorder.ondataavailable = event => {
            if (event.data.size > 0) {
                audioChunks.push(event.data);
            }
        };

        recorder.onstop = async () => {
            const audioBlob = new Blob(audioChunks, {
                type: recorder.mimeType || "audio/webm"
            });

            stream.getTracks().forEach(track => track.stop());

            recording = false;
            recordBtn.classList.remove("recording");
            recordBtn.innerHTML = "<span>🎙️</span>";

            if (audioBlob.size === 0) {
                setStatus("녹음된 음성이 없습니다. 다시 시도해 주세요.");
                return;
            }

            await processAudio(audioBlob);
        };

        recorder.start();
        recording = true;

        recordBtn.classList.add("recording");
        recordBtn.innerHTML = "<span>⏹️</span>";

        setStatus("듣고 있습니다. 말씀해 주세요.");
        micGuide.textContent = "녹음을 끝내려면 버튼을 다시 누르세요.";

    } catch (error) {
        setStatus(error.message || "마이크 접근에 실패했습니다.");
    }
}

// 음성 업로드 및 목적지 검색
async function processAudio(blob) {
    try {
        setLoading("음성을 텍스트로 변환하고 있습니다...");

        const extension = blob.type.includes("mp4") ? "mp4" : "webm";

        const formData = new FormData();
        formData.append("audio", blob, `recording.${extension}`);

        const transcriptionResponse = await fetch("/api/transcribe", {
            method: "POST",
            body: formData
        });

        const transcription = await transcriptionResponse.json();

        if (!transcriptionResponse.ok) {
            throw new Error(transcription.error);
        }

        const text = transcription.text;

        transcriptBox.textContent = `인식 결과: ${text}`;

        await extractAndSearch(text);

    } catch (error) {
        setStatus(error.message || "음성 처리에 실패했습니다.");
        resultsBox.innerHTML = `
            <p class="empty">
                다시 말씀해 주세요.
            </p>`;
    }
}

// GPT 목적지 추출
async function extractAndSearch(text) {
    setLoading("AI가 목적지를 분석하고 있습니다...");

    const response = await fetch("/api/extract", {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({ text })
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.error || "목적지 추출 실패");
    }

    setStatus(`목적지: ${data.destination}`);

    await searchPlaces(data.search_query);
}

// Kakao 장소 검색
async function searchPlaces(query) {
    setLoading("주변 장소를 검색하고 있습니다...");

    const response = await fetch("/api/search", {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({ query })
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.error || "장소 검색 실패");
    }

    if (!data.places || data.places.length === 0) {
        setStatus("검색 결과가 없습니다. 다른 이름으로 다시 말씀해 주세요.");
        resultsBox.innerHTML = `
            <p class="empty">
                목적지를 찾을 수 없습니다.
            </p>`;
        return;
    }

    setStatus(`${data.total}개의 장소를 찾았습니다.`);
    renderPlaces(data.places);
}

// 검색 결과 표시
function renderPlaces(places) {
    resultsBox.innerHTML = "";

    places.forEach(place => {
        const card = document.createElement("div");
        card.className = "place-card";

        const name = document.createElement("h3");
        name.textContent = place.name || "이름 없음";

        const address = document.createElement("p");
        address.textContent = place.address || "주소 정보 없음";

        const category = document.createElement("p");
        category.textContent = place.category || "";

        const button = document.createElement("button");
        button.textContent = "🚗 TMAP으로 길 안내";

        button.addEventListener("click", () => {
            openTmap(place);
        });

        card.append(name, address, category, button);
        resultsBox.appendChild(card);
    });
}

// TMAP 목적지 연결
function openTmap(place) {
    const longitude = Number(place.longitude);
    const latitude = Number(place.latitude);

    if (!Number.isFinite(longitude) ||
        !Number.isFinite(latitude)) {
        setStatus("목적지 좌표를 확인할 수 없습니다.");
        return;
    }

    const params = new URLSearchParams({
        rGoName: place.name || "목적지",
        rGoX: String(longitude),
        rGoY: String(latitude)
    });

    const tmapUrl = `tmap://route?${params.toString()}`;

    setStatus("TMAP 앱으로 연결합니다.");

    window.location.href = tmapUrl;

    micGuide.textContent =
        "TMAP이 설치되어 있지 않으면 앱 설치가 필요합니다.";
}

// 직접 입력 검색
document.getElementById("manualSearchBtn")
    .addEventListener("click", async () => {
        const query = document.getElementById("manualQuery")
            .value.trim();

        if (!query) {
            setStatus("검색할 목적지를 입력해 주세요.");
            return;
        }

        transcriptBox.textContent = `직접 입력: ${query}`;

        try {
            await searchPlaces(query);
        } catch (error) {
            setStatus(error.message);
        }
    });

// Enter 키 검색
document.getElementById("manualQuery")
    .addEventListener("keydown", event => {
        if (event.key === "Enter") {
            document.getElementById("manualSearchBtn").click();
        }
    });
