// =================================================================================
// 1. GLOBAL VARIABLES & STATE MANAGEMENT
// =================================================================================

const API_BASE_URL = 'http://127.0.0.1:5000';
let currentShloka = null;
let activeSpeechId = null;
let currentLanguage = 'en';
let currentPoetry = null;
let currentMantra = null;
let mantraAudio = null;
let isLooping = false;
let mantraTimer = null;
let speechSynth = window.speechSynthesis;
let confirmCallback = null;
let mantrasData = [];
let currentKrishnaVideo = null;
let krishnaAudioUtterance = null;
let journalEntries = [];
let currentMeditationScript = null;
let meditationUtterances = [];
let currentUtteranceIndex = 0;
let meditationQueueActive = false; // ADD this global flag
let availableVoices = [];
// This function loads the list of voices provided by the browser
function loadVoices() {
  availableVoices = speechSynth.getVoices();
}

// Load voices initially and set up an event listener for when they change
loadVoices();
if (speechSynth.onvoiceschanged !== undefined) {
  speechSynth.onvoiceschanged = loadVoices;
}

// This helper function intelligently searches for the best available voice
function selectBestVoice(lang) {
    if (availableVoices.length === 0) {
        // Fallback in case voices haven't loaded yet.
        availableVoices = speechSynth.getVoices();
    }
    
    // A list of preferred, natural-sounding voice names.
    const preferredVoiceNames = [
        'Google US English', 
        'Microsoft Zira - English (United States)',
        'Samantha', // Common on Apple devices
        'Google UK English Female',
        'Google हिन्दी', // For Hindi
    ];

    // 1. Try to find a preferred, high-quality voice for the specific language.
    let bestVoice = availableVoices.find(voice => voice.lang === lang && preferredVoiceNames.includes(voice.name));
    if (bestVoice) return bestVoice;

    // 2. If not found, try to find a "network" voice (often higher quality) for that language.
    bestVoice = availableVoices.find(voice => voice.lang === lang && !voice.localService);
    if (bestVoice) return bestVoice;

    // 3. As a fallback, find any voice for that language.
    bestVoice = availableVoices.find(voice => voice.lang === lang);
    if (bestVoice) return bestVoice;

    return null; // If no suitable voice is found, let the browser use its default.
}

// =================================================================================
// 2. INITIALIZATION & CORE APP LOGIC
// =================================================================================

document.addEventListener('DOMContentLoaded', function() {
    initializeApp();
});

function initializeApp() {
    // Setup event listeners
    document.getElementById('userQuery').addEventListener('keypress', function(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            findGuidance();
        }
    });
        // Add event listener to handle exiting fullscreen (e.g., with the 'Esc' key)
    document.addEventListener('fullscreenchange', () => {
        // If no element is in fullscreen, it means we have exited.
        if (!document.fullscreenElement) {
            // If a meditation was active when we exited, stop everything.
            if (meditationQueueActive) {
                stopMeditationPlayback();
                const video = document.getElementById('meditationVideo');
                if (video) {
                    video.pause();
                    video.currentTime = 0;
                }
                // Ensure the script content is visible again inside the modal.
                const contentEl = document.getElementById('meditationContent');
                if (contentEl) {
                    contentEl.style.display = 'block';
                }
            }
        }
    });

    // Load user preferences and data
    loadUserLanguage();
    updateStats();
    updateDailyStreak();
    loadBookmarkedShlokas();
    loadSavedPoetry();
    loadJournal();
}

function loadUserLanguage() {
    const savedLanguage = localStorage.getItem('selectedLanguage');
    if (savedLanguage) {
        currentLanguage = savedLanguage;
        document.getElementById('languageSelect').value = savedLanguage;
    }
}

// =================================================================================
// 3. API COMMUNICATION
// =================================================================================

async function findGuidance() {
    const query = document.getElementById('userQuery').value.trim();
    if (!query) {
        showNotification('Please enter your concern or question.', { type: 'info' });
        return;
    }
    
    showLoading(true);
    hideResults();
    
    try {
        const response = await fetch(`${API_BASE_URL}/get_shloka`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query })
        });
        
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || `HTTP error! status: ${response.status}`);
        }
        
        if (data.error === 'out_of_context') {
            showNotification(data.message, { type: 'info' });
            return;
        }

        if (data.error) {
            throw new Error(data.error);
        }
        
        currentShloka = data;
        currentShloka.originalQuery = query; // FIX: Store the user's query
        await displayResults(data);
        saveToHistory(query, data);
        
    } catch (error) {
        console.error('Error fetching guidance:', error);
        showNotification(`Error: ${error.message || 'Unable to fetch guidance.'}`, { type: 'error' });
    } finally {
        showLoading(false);
    }
}

async function getRandomShloka() {
    showLoading(true);
    hideResults();
    
    try {
        const response = await fetch(`${API_BASE_URL}/random_shloka`);
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        
        const data = await response.json();
        if (data.error) throw new Error(data.error);
        
        currentShloka = data;
        currentShloka.originalQuery = 'general life guidance'; // FIX: Provide a default query
        await displayResults(data);
        saveToHistory('Random Daily Wisdom', data);
        
    } catch (error) {
        console.error('Error fetching random shloka:', error);
        showNotification('Unable to fetch random wisdom. Please try again.', { type: 'error' });
    } finally {
        showLoading(false);
    }
}

async function translateText(text) {
    if (!text || currentLanguage === 'en') return text;

    try {
        const response = await fetch(`${API_BASE_URL}/translate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text, target_language: currentLanguage })
        });
        
        if (!response.ok) throw new Error(`Translation failed: ${response.status}`);
        
        const data = await response.json();
        return data.translated_text || text;
        
    } catch (error) {
        console.error('Translation error:', error);
        return text; // Return original text if translation fails
    }
}

async function getDeepDive() {
    if (!currentShloka?.keywords?.length) {
        showNotification('No keywords available for deep dive analysis.', { type: 'info' });
        return;
    }
    
    const concept = currentShloka.keywords[0];
    showDeepDiveModal();
    document.getElementById('deepDiveContent').innerHTML = '<div class="loading-text">Analyzing philosophical concepts...</div>';
    
    try {
        const response = await fetch(`${API_BASE_URL}/deep_dive`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ concept })
        });
        
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        
        const data = await response.json();
        if (data.error) throw new Error(data.error);
        
        const explanation = await translateText(data.deep_explanation);
        
        document.getElementById('deepDiveContent').innerHTML = `
            <h4 style="color: #667eea; margin-bottom: 15px;">Analysis of: ${concept}</h4>
            <div style="white-space: pre-line;">${explanation}</div>
        `;
        
    } catch (error) {
        console.error('Deep dive error:', error);
        document.getElementById('deepDiveContent').innerHTML = `<div style="color: #ff6b6b; text-align: center; padding: 20px;">Unable to generate deep dive analysis. Please try again later.</div>`;
    }
}

async function generatePoetry(style) {
    if (!currentShloka) return;
    
    document.querySelector('.poetry-styles').style.display = 'none';
    const poetryContent = document.getElementById('poetryContent');
    poetryContent.style.display = 'block';
    document.getElementById('poetryStyleTitle').textContent = `Generating ${style} poetry...`;
    document.getElementById('poetryText').innerHTML = '<div class="loading-text">Crafting poetic interpretation...</div>';
    
    try {
        const response = await fetch(`${API_BASE_URL}/poetry_mode`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...currentShloka, style })
        });
        
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        const data = await response.json();
        if (data.error) throw new Error(data.error);
        
        const poetryText = await translateText(data.poetic_interpretation);
        
        currentPoetry = { text: poetryText, style: data.style, originalShloka: currentShloka.shloka };
        document.getElementById('poetryText').textContent = poetryText;
        document.getElementById('poetryStyleTitle').textContent = `${style.charAt(0).toUpperCase() + style.slice(1)} Poetry`;
        
    } catch (error) {
        console.error('Poetry generation error:', error);
        document.getElementById('poetryText').innerHTML = `<div style="color: #ff6b6b; text-align: center; padding: 20px;">Unable to generate poetry. Please try again.</div>`;
    }
}


// =================================================================================
// 4. UI DISPLAY & INTERACTION
// =================================================================================

async function displayResults(data) {
    const translation = await translateText(data.translation);
    const explanation = await translateText(data.explanation);
    const guidance = await translateText(data.personalized_guidance);

    document.getElementById('shlokaText').textContent = data.shloka;
    document.getElementById('translationText').textContent = translation;
    document.getElementById('explanationText').textContent = explanation;
    document.getElementById('guidanceText').textContent = guidance;
    
    const keywordsList = document.getElementById('keywordsList');
    keywordsList.innerHTML = '';
    
    if (data.keywords?.length) {
        data.keywords.forEach(keyword => {
            const keywordTag = document.createElement('span');
            keywordTag.className = 'keyword-tag';
            keywordTag.textContent = keyword;
            keywordTag.onclick = () => exploreKeyword(keyword);
            keywordsList.appendChild(keywordTag);
        });
    }
    
    updateBookmarkButton();
    showResults();
}

function updateBookmarkButton() {
    if (!currentShloka) return;
    const bookmarks = JSON.parse(localStorage.getItem('bookmarkedShlokas')) || {};
    const button = document.getElementById('bookmarkBtn');
    
    if (bookmarks[currentShloka.shloka]) {
        button.classList.add('bookmarked');
        button.innerHTML = '<i class="fas fa-bookmark"></i>';
        button.title = 'Bookmarked';
    } else {
        button.classList.remove('bookmarked');
        button.innerHTML = '<i class="far fa-bookmark"></i>';
        button.title = 'Bookmark';
    }
}

function showLoading(show) {
    const spinner = document.getElementById('loadingSpinner');
    const button = document.getElementById('seekGuidanceBtn');
    spinner.style.display = show ? 'block' : 'none';
    button.disabled = show;
    button.innerHTML = show ? '<i class="fas fa-spinner fa-spin"></i> Seeking...' : '<i class="fas fa-search"></i> Seek Guidance';
}

function showResults() {
    const resultsSection = document.getElementById('resultsSection');
    resultsSection.style.display = 'block';
    resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function hideResults() {
    document.getElementById('resultsSection').style.display = 'none';
}

function setQuickProblem(problemText) {
    document.getElementById('userQuery').value = problemText;
    document.getElementById('userQuery').focus();
}

async function changeLanguage() {
    currentLanguage = document.getElementById('languageSelect').value;
    localStorage.setItem('selectedLanguage', currentLanguage);
    
    if (currentShloka) {
        showLoading(true);
        await displayResults(currentShloka);
        showLoading(false);
    }
}

function exploreKeyword(keyword) {
    document.getElementById('userQuery').value = `Tell me more about ${keyword}`;
    findGuidance();
    window.scrollTo(0, 0);
}

// =================================================================================
// 5. DATA HANDLING (LocalStorage) & STATS
// =================================================================================

function updateDailyStreak() {
    const today = new Date().toDateString();
    const lastVisit = localStorage.getItem('lastVisitDate');
    let streak = parseInt(localStorage.getItem('dailyStreak')) || 0;
    
    if (lastVisit !== today) {
        const yesterday = new Date(Date.now() - 86400000).toDateString();
        streak = (lastVisit === yesterday) ? streak + 1 : 1;
        localStorage.setItem('dailyStreak', streak);
        localStorage.setItem('lastVisitDate', today);
    }
    
    document.getElementById('streakCount').textContent = streak;
}

function updateStats() {
    const streak = localStorage.getItem('dailyStreak') || 0;
    const bookmarks = JSON.parse(localStorage.getItem('bookmarkedShlokas')) || {};
    const history = JSON.parse(localStorage.getItem('guidanceHistory')) || [];
    
    document.getElementById('streakCount').textContent = streak;
    document.getElementById('bookmarkCount').textContent = Object.keys(bookmarks).length;
    document.getElementById('historyCount').textContent = history.length;
}

function saveToHistory(query, result) {
    let history = JSON.parse(localStorage.getItem('guidanceHistory')) || [];
    history.unshift({ query, shloka: result.shloka, timestamp: new Date().toISOString() });
    if (history.length > 50) history.pop();
    localStorage.setItem('guidanceHistory', JSON.stringify(history));
    updateStats();
}
function showJournal() {
    renderJournal();
    document.getElementById('journalModal').style.display = 'flex';
}

function closeJournal() {
    document.getElementById('journalModal').style.display = 'none';
}

function loadJournal() {
    journalEntries = JSON.parse(localStorage.getItem('reflectionJournal')) || [];
    updateStats();
}

function saveJournalEntry() {
    const entryText = document.getElementById('journalEntry').value.trim();
    if (!entryText) return;

    const newEntry = {
        timestamp: Date.now(),
        text: entryText
    };

    journalEntries.unshift(newEntry);
    localStorage.setItem('reflectionJournal', JSON.stringify(journalEntries));
    document.getElementById('journalEntry').value = '';
    renderJournal();
    updateStats();
}

function deleteJournalEntry(timestamp) {
    journalEntries = journalEntries.filter(entry => entry.timestamp !== timestamp);
    localStorage.setItem('reflectionJournal', JSON.stringify(journalEntries));
    renderJournal();
    showNotification('Reflection deleted.');
}

function renderJournal() {
    const listEl = document.getElementById('journalList');
    document.getElementById('analyzeJournalBtn').style.display = journalEntries.length > 2 ? 'flex' : 'none';

    if (journalEntries.length === 0) {
        listEl.innerHTML = '<p class="no-entries">Your journal is empty. Write your first reflection above.</p>';
        return;
    }
    
    listEl.innerHTML = journalEntries.map(entry => `
        <div class="journal-item">
            <div class="journal-item-header">
                <span>${new Date(entry.timestamp).toLocaleString()}</span>
                <button class="delete-journal-btn" onclick="deleteJournalEntry(${entry.timestamp})" title="Delete Reflection">
                    <i class="fas fa-trash-alt"></i>
                </button>
            </div>
            <p>${entry.text}</p>
        </div>
    `).join('');
}

async function analyzeJournal() {
    const analysisSection = document.getElementById('journalAnalysisSection');
    analysisSection.style.display = 'block';
    analysisSection.innerHTML = '<div class="loading-text">Analyzing your path...</div>';

    const recentEntries = journalEntries.slice(0, 7).map(e => e.text);

    try {
        const response = await fetch(`${API_BASE_URL}/analyze_journal`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ entries: recentEntries })
        });
        const analysis = await response.json();
        if (analysis.error) throw new Error(analysis.error);

        analysisSection.innerHTML = `
    <h4><i class="fas fa-brain"></i> Your Path's Echo</h4>
    <div id="analysisText">
        <p><strong>Recurring Emotion:</strong> ${analysis.emotion}</p>
        <p><strong>Primary Theme:</strong> ${analysis.topic}</p>
        <p><strong>A Guiding Word for You:</strong> <span class="keyword-tag">${analysis.suggestion}</span></p>
        <p><strong>Summary:</strong> <em>${analysis.summary}</em></p>
    </div>
    <button onclick="speakText('analysisText')" class="listen-btn" style="background: rgba(13, 148, 136, 0.15); border-color: #0d9488; color: #0d9488; font-weight: 500;">
        <i class="fas fa-volume-up"></i> Listen to Analysis
    </button>
`;
    } catch (error) {
        analysisSection.innerHTML = `<p style="color: red;">Could not complete analysis. Please try again later.</p>`;
        console.error("Journal analysis error:", error);
    }
}


// =================================================================================
// 6. FEATURE: GUIDED MEDITATION (was 7)
// =================================================================================

async function startMeditation() {
    if (!currentShloka) {
        showNotification("Please seek guidance to get a shloka first.", { type: 'info' });
        return;
    }

    const modal = document.getElementById('meditationModal');
    const contentEl = document.getElementById('meditationContent');
    
    contentEl.style.display = 'block';

    modal.style.display = 'flex';
    contentEl.innerHTML = '<div class="loading-text">Crafting your personalized meditation script...</div>';
    
    try {
        const response = await fetch(`${API_BASE_URL}/generate_meditation`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                query: currentShloka.originalQuery,
                shloka: currentShloka.shloka,
                translation: currentShloka.translation,
            })
        });
        const data = await response.json();
        if (data.error) throw new Error(data.error);

        currentMeditationScript = data.meditation_script;

        
        
        const scriptHtml = currentMeditationScript.replace(/\[PAUSE:\d+\]/g, '<br><p style="text-align:center; color:#718096; font-style:italic;">... pause ...</p><br>').replace(/\n/g, '<br><br>');
        
        contentEl.innerHTML = `
            <div id="meditation-script" style="padding-right: 15px;">${scriptHtml}</div>
            <div id="meditation-raw-script" style="display:none;">${currentMeditationScript}</div>
            <button onclick="speakMeditationScript('meditation-raw-script')" class="listen-btn" style="width: 100%; justify-content: center; margin-top: 20px; background: #38b2ac; border-color: #2c7a7b; color: white; padding: 12px 15px; font-size: 16px;">
                <i class="fas fa-play"></i> Begin Guided Meditation
            </button>
        `;

    } catch (error) {
        contentEl.innerHTML = `<p style="color: red; text-align: center;">Could not generate meditation. Please try again.</p>`;
        console.error("Meditation generation error:", error);
    }
}

function closeMeditationModal() {
    stopMeditationPlayback();
    closeFullscreen(); // Exit fullscreen if the user closes the modal
    
    const modal = document.getElementById('meditationModal');
    const video = document.getElementById('meditationVideo');
    const contentEl = document.getElementById('meditationContent');

    if (video) {
        video.pause();
        video.currentTime = 0;
    }

    if (contentEl) {
        contentEl.style.display = 'block';
    }

    if (modal) {
        modal.style.display = 'none';
    }
}

function speakMeditationScript(elementId) {
    const scriptText = document.getElementById(elementId)?.textContent;
    const video = document.getElementById('meditationVideo');
    const contentEl = document.getElementById('meditationContent');
    if (!scriptText || !speechSynth || !video || !contentEl) return;

    stopMeditationPlayback();

    // 1. Request fullscreen, start video, and hide the script content
    openFullscreen(video);
    video.volume = 1.0;
    video.play().catch(e => console.error("Video play failed:", e));
    contentEl.style.display = 'none';

    // 2. Set up utterances
    const parts = scriptText.split(/(\[PAUSE:\d+\])/g).filter(p => p.trim() !== '');
    meditationUtterances = [];
    parts.forEach(part => {
        const pauseMatch = part.match(/\[PAUSE:(\d+)\]/);
        if (pauseMatch) {
            meditationUtterances.push({ type: 'pause', duration: parseInt(pauseMatch[1], 10) * 1000 });
        } else if (part.trim().length > 0) {
            const utterance = new SpeechSynthesisUtterance(part.trim());
            utterance.lang = 'en-US'; // Best for guided meditation
            const bestVoice = selectBestVoice(utterance.lang);
            if (bestVoice) utterance.voice = bestVoice;
            utterance.volume = 0.95;
            utterance.rate = 0.85;
            utterance.pitch = 0.9;
            meditationUtterances.push({ type: 'speech', utterance: utterance });
        }
    });

    // 3. Define what happens when the meditation ends
    const onSequenceEnd = () => {
        closeFullscreen(); // Exit fullscreen mode
        if (video) {
            video.pause();
            video.currentTime = 0;
        }
        if (contentEl) {
            contentEl.style.display = 'block'; // Show the script again
        }
        meditationQueueActive = false;
    };

    let currentUtteranceIndex = 0;
    meditationQueueActive = true;

    // 4. Function to process the speech/pause queue
    const processQueue = () => {
        if (!meditationQueueActive || currentUtteranceIndex >= meditationUtterances.length) {
            if (meditationQueueActive) onSequenceEnd();
            return;
        }
        const part = meditationUtterances[currentUtteranceIndex];
        currentUtteranceIndex++;
        if (part.type === 'speech') {
            part.utterance.onend = processQueue;
            part.utterance.onerror = (event) => {
                console.error("Speech error:", event.error);
                processQueue();
            };
            speechSynth.speak(part.utterance);
        } else if (part.type === 'pause') {
            setTimeout(processQueue, part.duration);
        }
    };

    // 5. Start the queue
    processQueue();
}

function stopMeditationPlayback() {
    meditationQueueActive = false;
    speechSynth.cancel();
}

/* View in fullscreen */
function openFullscreen(elem) {
  if (elem.requestFullscreen) {
    elem.requestFullscreen();
  } else if (elem.webkitRequestFullscreen) { /* Safari */
    elem.webkitRequestFullscreen();
  } else if (elem.msRequestFullscreen) { /* IE11 */
    elem.msRequestFullscreen();
  }
}

/* Close fullscreen */
function closeFullscreen() {
  if (document.exitFullscreen) {
    document.exitFullscreen();
  } else if (document.webkitExitFullscreen) { /* Safari */
    document.webkitExitFullscreen();
  } else if (document.msExitFullscreen) { /* IE11 */
    document.msExitFullscreen();
  }
}

// =================================================================================
// 7. FEATURE: BOOKMARKS (was 6)
// =================================================================================

function bookmarkShloka() {
    if (!currentShloka) return;
    
    const bookmarks = JSON.parse(localStorage.getItem('bookmarkedShlokas')) || {};
    const shlokaKey = currentShloka.shloka;
    
    if (bookmarks[shlokaKey]) {
        // It's already bookmarked, so un-bookmark it
        delete bookmarks[shlokaKey];
        showNotification('Bookmark removed.');
    } else {
        bookmarks[shlokaKey] = { ...currentShloka, timestamp: new Date().toISOString() };
        showNotification('Shloka bookmarked!');
    }
    
    localStorage.setItem('bookmarkedShlokas', JSON.stringify(bookmarks));
    updateBookmarkButton();
    updateStats();
    loadBookmarkedShlokas();
}

function loadBookmarkedShlokas() {
    const bookmarks = JSON.parse(localStorage.getItem('bookmarkedShlokas')) || {};
    const bookmarkedList = document.getElementById('bookmarkedList');
    const bookmarkedSection = document.getElementById('bookmarkedSection');
    
    const sortedBookmarks = Object.values(bookmarks).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    
    if (sortedBookmarks.length === 0) {
        bookmarkedSection.style.display = 'none';
        return;
    }
    
    bookmarkedSection.style.display = 'block';
    bookmarkedList.innerHTML = sortedBookmarks.map(bookmark => `
        <div class="bookmarked-item" onclick='loadBookmarkedShloka(${JSON.stringify(bookmark)})'>
            <div class="bookmarked-shloka">${bookmark.shloka.substring(0, 80)}...</div>
            <div class="bookmarked-translation">${bookmark.translation.substring(0, 120)}...</div>
        </div>
    `).join('');
}

function loadBookmarkedShloka(bookmarkData) {
    currentShloka = bookmarkData;
    displayResults(currentShloka);
    window.scrollTo(0, 0);
}

function clearAllBookmarks() {
    const bookmarks = JSON.parse(localStorage.getItem('bookmarkedShlokas')) || {};
    if (Object.keys(bookmarks).length === 0) {
        showNotification("There are no bookmarks to clear.", {type: 'info'});
        return;
    }

    showConfirmModal(
        'Clear All Bookmarks',
        'Are you sure you want to delete all your bookmarked shlokas? This action cannot be undone.',
        (isConfirmed) => {
            if (isConfirmed) {
                localStorage.removeItem('bookmarkedShlokas');
                loadBookmarkedShlokas();
                updateStats();
                updateBookmarkButton();
                showNotification("All bookmarks have been cleared.");
            }
        }
    );
}

// =================================================================================
// 8. FEATURE: POETRY (was 7)
// =================================================================================
function speakPoetry() {
    const poetryElementId = 'poetryText';
    const text = document.getElementById(poetryElementId)?.textContent;

    // If poetry is already playing, stop it.
    if (speechSynth.speaking && activeSpeechId === poetryElementId) {
        speechSynth.cancel();
        activeSpeechId = null;
        return;
    }

    if (!text || text.includes('Crafting') || text.includes('Unable')) {
        showNotification('Poetry is not ready to be read.', {type: 'info'});
        return;
    }

    // Stop any other speech.
    speechSynth.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    const languageMap = {
        'en': 'en-US', 'hi': 'hi-IN', 'te': 'te-IN', 'kn': 'kn-IN', 'ta': 'ta-IN',
        'sa': 'hi-IN', 'bn': 'bn-IN', 'mr': 'mr-IN', 'fr': 'fr-FR', 'or': 'en-IN', 'gu': 'gu-IN'
    };
    utterance.lang = languageMap[currentLanguage] || 'en-US';
    
    const bestVoice = selectBestVoice(utterance.lang);
    if (bestVoice) {
        utterance.voice = bestVoice;
    }
    
    utterance.volume = 0.8;
    utterance.rate = 0.85;
    utterance.pitch = 0.95;

    // When speech ends, clear the active ID.
    utterance.onend = () => {
        activeSpeechId = null;
    };

    // Set the active ID and speak.
    activeSpeechId = poetryElementId;
    speechSynth.speak(utterance);
}

function showPoetryStyles() {
    document.querySelector('.poetry-styles').style.display = 'block';
    document.getElementById('poetryContent').style.display = 'none';
}


function loadSavedPoetry() {
    const savedPoetry = JSON.parse(localStorage.getItem('savedPoetry')) || [];
    const poetryList = document.getElementById('savedPoetryList');
    const savedPoetrySection = document.getElementById('savedPoetrySection');
    
    if (savedPoetry.length === 0) {
        savedPoetrySection.style.display = 'none';
        return;
    }
    
    savedPoetrySection.style.display = 'block';
    poetryList.innerHTML = savedPoetry.map(p => `
        <div class="poetry-item" onclick='viewSavedPoetry(${JSON.stringify(p)})'>
            <div class="poetry-item-header"><span class="poetry-style-tag">${p.style}</span></div>
            <div class="poetry-preview">${p.text.substring(0, 100)}...</div>
        </div>
    `).join('');
}

function viewSavedPoetry(poetry) {
    currentPoetry = poetry;
    showPoetryOptions();
    document.querySelector('.poetry-styles').style.display = 'none';
    const poetryContent = document.getElementById('poetryContent');
    poetryContent.style.display = 'block';
    document.getElementById('poetryStyleTitle').textContent = `${poetry.style.charAt(0).toUpperCase() + poetry.slice(1)} Poetry (Saved)`;
    document.getElementById('poetryText').textContent = poetry.text;
}

function clearAllPoetry() {
    const savedPoetry = JSON.parse(localStorage.getItem('savedPoetry')) || [];
    if (savedPoetry.length === 0) {
        showNotification("Your poetry collection is already empty.", { type: 'info' });
        return;
    }

    showConfirmModal(
        'Clear Poetry Collection',
        'Are you sure you want to delete your entire poetry collection? This action cannot be undone.',
        (isConfirmed) => {
            if (isConfirmed) {
                localStorage.removeItem('savedPoetry');
                loadSavedPoetry();
                showNotification("Your poetry collection has been cleared.");
            }
        }
    );
}

function showPoetryOptions() {
    if (!currentShloka) {
        showNotification('Please get a shloka first before using poetry mode.', { type: 'info' });
        return;
    }
    document.getElementById('poetryModal').style.display = 'flex';
    document.querySelector('.poetry-styles').style.display = 'block';
    document.getElementById('poetryContent').style.display = 'none';
}

function savePoetry() {
    if (!currentPoetry) return;
    let savedPoetry = JSON.parse(localStorage.getItem('savedPoetry')) || [];
    savedPoetry.unshift({ ...currentPoetry, id: Date.now() });
    if (savedPoetry.length > 20) savedPoetry.pop();
    localStorage.setItem('savedPoetry', JSON.stringify(savedPoetry));
    showNotification('Poetry saved to your collection!');
    loadSavedPoetry();
}

// =================================================================================
// 9. FEATURE: MANTRAS (was 8)
// =================================================================================

async function showMantras() {
    document.getElementById('mantrasModal').style.display = 'flex';
    document.body.style.overflow = 'hidden';
    
    if (mantrasData.length === 0) {
        mantrasData = getDefaultMantras();
    }
    
    showMantrasSelection();
}

function getDefaultMantras() {
    // This is a fallback if a backend endpoint for mantras isn't available.
        return [
        {
            id: 1,
            name: "Om Mani Padme Hum",
            sanskrit: "ॐ मणि पद्मे हूँ",
            transliteration: "Om Mani Padme Hum",
            meaning: "The jewel in the lotus",
            full_meaning: "This is the mantra of Avalokiteshvara, the bodhisattva of compassion. It invokes the blessings of compassion and purifies negative karma.",
            benefits: ["Develops compassion", "Purifies mind", "Brings peace", "Removes obstacles"],
            tradition: "Tibetan Buddhism",
            category: "compassion",
            audio_guide: "Chant slowly with deep breath, focusing on compassion for all beings"
        },
        {
            id: 2,
            name: "Gayatri Mantra",
            sanskrit: "ॐ भूर्भुवः स्वः तत्स वितुर्वरेण्यं भर्गो देवस्य धीमहि धियो यो नः प्रचोदयात्",
            transliteration: "Om Bhur Bhuvaḥ Swaḥ Tat-savitur Vareñyaṃ Bhargo Devasya Dhīmahi Dhiyo Yo Naḥ Prachodayāt",
            meaning: "We meditate on the divine light of the sun which illuminates our intellect",
            full_meaning: "A prayer for enlightenment and wisdom, asking the divine to illuminate our minds and guide us toward truth and righteousness.",
            benefits: ["Enhances wisdom", "Purifies mind", "Brings clarity", "Spiritual protection"],
            tradition: "Hinduism (Vedic)",
            category: "wisdom",
            audio_guide: "Chant during sunrise or sunset, visualizing divine light filling your being"
        },
        {
            id: 3,
            name: "Om Namah Shivaya",
            sanskrit: "ॐ नमः शिवाय",
            transliteration: "Om Namah Shivaya",
            meaning: "I bow to Shiva",
            full_meaning: "A powerful mantra that honors Lord Shiva, representing the divine consciousness within. It helps in self-realization and inner transformation.",
            benefits: ["Inner transformation", "Destroys ego", "Brings peace", "Spiritual awakening"],
            tradition: "Hinduism (Shaivism)",
            category: "transformation",
            audio_guide: "Chant with devotion, feeling the divine presence within your heart"
        },
        {
            id: 4,
            name: "Hare Krishna",
            sanskrit: "हरे कृष्ण हरे कृष्ण कृष्ण कृष्ण हरे हरे । हरे राम हरे राम राम राम हरे हरे ॥",
            transliteration: "Hare Krishna Hare Krishna Krishna Krishna Hare Hare, Hare Rama Hare Rama Rama Rama Hare Hare",
            meaning: "O Lord Krishna and Lord Rama, please engage me in Your devotional service.",
            full_meaning: "This is the Maha Mantra, a powerful 16-word Vaishnava mantra dedicated to Lord Krishna and Lord Rama. Chanting this mantra purifies the heart, awakens divine love, and brings one closer to the Supreme Being.",
            benefits: ["Purifies the heart","Brings inner joy and peace","Awakens divine love","Frees from material anxieties","Strengthens spiritual consciousness"],
            tradition: "Hinduism (Vaishnavism, ISKCON)",
            category: "devotion",
            audio_guide: "Chant each word with full focus and love, letting the divine names vibrate in your heart and soul"
        },
        {
            id: 5,
            name: "Om Ganapataye Namaha",
            sanskrit: "ॐ गं गणपतये नमः",
            transliteration: "Om Gam Ganapataye Namaha",
            meaning: "Salutations to Lord Ganesha",
            full_meaning: "A mantra to remove obstacles and invoke the blessings of Ganesha, the deity of wisdom, beginnings, and success. It is often chanted before starting any new venture or task.",
            benefits: [ "Removes obstacles", "Enhances focus and clarity", "Invokes wisdom", "Ensures successful beginnings" ],
            tradition: "Hinduism (Ganapatya)",
            category: "remover_of_obstacles",
            audio_guide: "Chant slowly and clearly, visualizing Lord Ganesha clearing your path."
        },
        {
            id: 6,
            name: "So Hum",
            sanskrit: "सोऽहम्",
            transliteration: "So Hum",
            meaning: "I am that",
            full_meaning: "A meditative mantra symbolizing the unity of individual consciousness with the universal consciousness. 'So' is inhalation, 'Hum' is exhalation—used to anchor awareness to the breath.",
            benefits: [ "Promotes mindfulness", "Deepens meditation", "Calms the nervous system", "Cultivates self-awareness" ],
            tradition: "Hinduism, Yoga, Vedanta",
            category: "meditation",
            audio_guide: "Inhale with 'So', exhale with 'Hum', feeling unity with the universe."
        },
        {
            id: 7,
            name: "Om Shanti Shanti Shanti",
            sanskrit: "ॐ शान्तिः शान्तिः शान्तिः",
            transliteration: "Om Shanti Shanti Shanti",
            meaning: "Peace, peace, peace",
            full_meaning: "A mantra to invoke peace at three levels—within, in the environment, and in the divine. It is commonly recited at the end of prayers or meditation.",
            benefits: [ "Invokes inner peace", "Harmonizes energy fields", "Soothes the mind", "Brings spiritual stillness" ],
            tradition: "Hinduism, Buddhism",
            category: "peace",
            audio_guide: "Recite slowly, with calm intention, letting each 'Shanti' settle deeper."
        },
        {
            id: 8,
            name: "Gate Gate Paragate Parasamgate Bodhi Svaha",
            sanskrit: "गते गते पारगते पारसंगते बोधि स्वाहा",
            transliteration: "Gate Gate Paragate Parasamgate Bodhi Svaha",
            meaning: "Gone, gone, gone beyond, gone completely beyond, enlightenment, hail!",
            full_meaning: "From the Heart Sutra in Mahayana Buddhism, this mantra expresses the journey to ultimate wisdom and enlightenment beyond worldly illusion.",
            benefits: [ "Opens the heart to wisdom", "Breaks illusion", "Assists in letting go", "Aligns with enlightenment" ],
            tradition: "Buddhism (Mahayana)",
            category: "enlightenment",
            audio_guide: "Chant rhythmically, letting go of all attachments and thoughts."
        },
        {
            id: 9,
            name: "Om Aim Saraswatyai Namaha",
            sanskrit: "ॐ ऐं सरस्वत्यै नमः",
            transliteration: "Om Aim Saraswatyai Namaha",
            meaning: "Salutations to Goddess Saraswati",
            full_meaning: "A mantra to invoke Saraswati, the goddess of wisdom, learning, and creative arts. Ideal for students, artists, and seekers of knowledge.",
            benefits: [ "Enhances memory and focus", "Invokes creativity", "Supports learning", "Deepens spiritual knowledge" ],
            tradition: "Hinduism (Shaktism)",
            category: "wisdom",
            audio_guide: "Chant before studying or creative work to invoke Saraswati's blessings."
        },
        {
            id: 10,
            name: "Maha Mrityunjaya Mantra",
            sanskrit: "ॐ त्र्यंबकं यजामहे सुगंधिं पुष्टिवर्धनम्। उर्वारुकमिव बंधनान्मृत्योर्मुक्षीय मामृतात्॥",
            transliteration: "Om Tryambakam Yajamahe Sugandhim Pushtivardhanam, Urvarukamiva Bandhanan Mrityor Mukshiya Maamritat",
            meaning: "We meditate on the three-eyed one, who nourishes and sustains all. May He liberate us from death and grant us immortality",
            full_meaning: "A powerful mantra for healing, longevity, and liberation from the cycle of death. Dedicated to Lord Shiva as the conqueror of death.",
            benefits: [ "Promotes healing and well-being", "Overcomes fear and illness", "Strengthens immunity and mind", "Offers protection from untimely death" ],
            tradition: "Hinduism (Shaivism)",
            category: "healing",
            audio_guide: "Chant with deep faith, especially during illness, crises, or full moon nights."
        },
        {
            id: 11,
            name: "Lokah Samastah Sukhino Bhavantu",
            sanskrit: "लोकाः समस्ताः सुखिनो भवन्तु",
            transliteration: "Lokah Samastah Sukhino Bhavantu",
            meaning: "May all beings everywhere be happy and free",
            full_meaning: "A universal prayer for the well-being of all living beings. It embodies compassion, service, and unity.",
            benefits: [ "Cultivates compassion", "Raises collective consciousness", "Encourages altruism", "Spreads peace and harmony" ],
            tradition: "Hinduism, Yoga",
            category: "compassion",
            audio_guide: "Chant with a heart full of love for all beings."
        },
        {
            id: 12,
            name: "Sacred River Mantra",
            sanskrit: "गंगे च यमुने चैव गोदावरि सरस्वति । नर्मदे सिन्धु कावेरि जलऽस्मिन्सन्निधिं कुरु ॥",
            transliteration: "Gange cha Yamune chaiva Godavari Saraswati, Narmade Sindhu Kaveri jalesmin sannidhim kuru",
            meaning: "May the sacred waters of the seven rivers be present in this water",
            full_meaning: "A Vedic mantra invoking the purifying energy of India’s sacred rivers. It is often used while sanctifying water before rituals or bathing.",
            benefits: [ "Purifies the environment and self", "Invokes sacredness in daily acts", "Aligns with nature and tradition", "Enhances ritual power" ],
            tradition: "Hinduism",
            category: "purification",
            audio_guide: "Recite gently while pouring or touching water with reverence."
        }
    ];
}

function showMantrasSelection() {
    document.querySelector('.mantras-selection').style.display = 'block';
    document.getElementById('mantraDisplay').style.display = 'none';
}

function selectMantra(mantraId) {
    const mantra = mantrasData.find(m => m.id === mantraId);
    if (!mantra) return;
    currentMantra = mantra;
    displaySelectedMantra(mantra);
}

function displaySelectedMantra(mantra) {
    document.querySelector('.mantras-selection').style.display = 'none';
    document.getElementById('mantraDisplay').style.display = 'block';
    
    document.getElementById('selectedMantraTitle').innerHTML = `<i class="fas fa-om"></i> ${mantra.name}`;
    document.getElementById('displayMantraSanskrit').textContent = mantra.sanskrit;
    document.getElementById('displayMantraTransliteration').textContent = mantra.transliteration;
    document.getElementById('displayMantraMeaning').textContent = mantra.meaning;
    document.getElementById('displayMantraExplanation').textContent = mantra.full_meaning;
    document.getElementById('displayChantingGuide').textContent = mantra.audio_guide;
    document.getElementById('displayTradition').textContent = mantra.tradition;
    
    const benefitsContainer = document.getElementById('displayMantraBenefits');
    benefitsContainer.innerHTML = '';
    mantra.benefits.forEach(benefit => {
        const tag = document.createElement('span');
        tag.className = 'benefit-tag';
        tag.innerHTML = `<i class="fas fa-star"></i> ${benefit}`;
        benefitsContainer.appendChild(tag);
    });
    
    resetPlaybackControls();
}

function resetPlaybackControls() {
    const playBtn = document.getElementById('playPauseBtn');
    playBtn.innerHTML = '<i class="fas fa-play"></i>';
    document.getElementById('loopBtn').classList.remove('active');
    isLooping = false;
    speechSynth.cancel();
}

function toggleMantraPlayback() {
    if (!currentMantra) return;
    if (speechSynth.speaking) {
        speechSynth.cancel();
    } else {
        startMantraChanting();
    }
}

function startMantraChanting() {
    if (!currentMantra) return;
    speechSynth.cancel();
    const utterance = new SpeechSynthesisUtterance(currentMantra.transliteration);
    const playBtn = document.getElementById('playPauseBtn');
    utterance.lang = 'hi-IN';

    const bestVoice = selectBestVoice(utterance.lang);
    if(bestVoice) {
        utterance.voice = bestVoice;
    }

    // Softer settings for mantras
    utterance.rate = 0.7;
    utterance.pitch = 0.9;
    utterance.volume = document.getElementById('volumeSlider').value;

    utterance.onstart = () => { playBtn.innerHTML = '<i class="fas fa-pause"></i>'; };
    utterance.onend = () => {
        playBtn.innerHTML = '<i class="fas fa-play"></i>';
        if (isLooping) setTimeout(() => { if(isLooping) startMantraChanting(); }, 1000);
    };
    speechSynth.speak(utterance);
}

function stopMantraPlayback() {
    speechSynth.cancel();
    isLooping = false;
    const playBtn = document.getElementById('playPauseBtn');
    if (playBtn) playBtn.innerHTML = '<i class="fas fa-play"></i>';
}

function toggleLoop() {
    isLooping = !isLooping;
    const loopBtn = document.getElementById('loopBtn');
    loopBtn.classList.toggle('active', isLooping);
    showNotification(`Loop mode ${isLooping ? 'enabled' : 'disabled'}.`);
    if (isLooping && !speechSynth.speaking) {
        startMantraChanting();
    }
}

function adjustVolume() {
    const volume = document.getElementById('volumeSlider').value;
    // For TTS, volume is set when creating utterances.
    // This provides user feedback.
    showNotification(`Volume set to ${Math.round(volume * 100)}%`);
}

function backToMantrasSelection() {
    stopMantraPlayback();
    showMantrasSelection();
}

// =================================================================================
// 10. FEATURE: AI KRISHNA GUIDANCE (was 9)
// =================================================================================

function showKrishnaVideo() {
    document.getElementById('krishnaVideoModal').style.display = 'flex';
    document.body.style.overflow = 'hidden';
    showVideoRequestForm();
}

function closeKrishnaVideoModal() {
    document.getElementById('krishnaVideoModal').style.display = 'none';
    document.body.style.overflow = 'auto';
    // Stop any playing audio
    if (krishnaAudioUtterance && speechSynth.speaking) {
        speechSynth.cancel();
    }
    krishnaAudioUtterance = null;
}

function showVideoRequestForm() {
    document.getElementById('videoRequestForm').style.display = 'block';
    document.getElementById('videoGenerationProgress').style.display = 'none';
    document.getElementById('generatedVideoDisplay').style.display = 'none';
}

async function generateKrishnaVideo() {
    const prompt = document.getElementById('krishnaPrompt').value.trim();
    const length = document.getElementById('videoLength').value;
    const style = document.getElementById('guidanceStyle').value;
    const setting = document.querySelector('input[name="videoSetting"]:checked').value;

    if (!prompt) {
        showNotification('Please share your concern or question first.', { type: 'info' });
        return;
    }

    showVideoGenerationProgress();

    try {
        updateProgressStep(1, 'Crafting divine wisdom for your situation...');
        const response = await fetch(`${API_BASE_URL}/generate_krishna_video`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                prompt: prompt,
                length: parseInt(length),
                style: style,
                setting: setting
            })
        });

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const videoData = await response.json();
        if (videoData.error) {
            throw new Error(videoData.error);
        }

        updateProgressStep(2, 'Creating Krishna\'s divine voice...');
        await simulateProcessingDelay(2000);

        updateProgressStep(3, 'Manifesting the sacred image...');
        await simulateProcessingDelay(3000);

        updateProgressStep(4, 'Divine guidance is ready!');
        await simulateProcessingDelay(1000);

        currentKrishnaVideo = {
            script: videoData.script,
            audioScript: videoData.audio_script,
            background_image: videoData.background_image,
            prompt: prompt,
            length: length,
            style: style,
            setting: setting,
            timestamp: new Date().toISOString()
        };

        showGeneratedVideo(currentKrishnaVideo);

    } catch (error) {
        console.error('Video generation error:', error);
        showVideoError('Unable to generate Krishna\'s guidance. Please try again.');
    }
}

function showVideoGenerationProgress() {
    document.getElementById('videoRequestForm').style.display = 'none';
    const progressContainer = document.getElementById('videoGenerationProgress');
    progressContainer.innerHTML = `
        <div class="progress-header">
            <div class="krishna-avatar generating">
                <i class="fas fa-crown"></i>
            </div>
            <h4>Krishna is preparing your divine guidance...</h4>
        </div>
        <div class="progress-steps">
            <div class="progress-step active" id="step1">
                <i class="fas fa-scroll"></i>
                <span>Crafting Divine Script</span>
            </div>
            <div class="progress-step" id="step2">
                <i class="fas fa-microphone"></i>
                <span>Creating Divine Voice</span>
            </div>
            <div class="progress-step" id="step3">
                <i class="fas fa-image"></i>
                <span>Generating Sacred Image</span>
            </div>
            <div class="progress-step" id="step4">
                <i class="fas fa-check-circle"></i>
                <span>Blessing Complete</span>
            </div>
        </div>
        <div class="progress-bar">
            <div class="progress-fill" id="progressFill"></div>
        </div>
        <p class="progress-text" id="progressText">Initializing...</p>
    `;
    progressContainer.style.display = 'block';
    document.getElementById('generatedVideoDisplay').style.display = 'none';
    resetProgressSteps();
    updateProgressBar(0);
}

function updateProgressStep(stepNumber, message) {
    for (let i = 1; i < stepNumber; i++) {
        const step = document.querySelector(`.progress-step:nth-child(${i})`);
        if (step) {
            step.classList.remove('active');
            step.classList.add('completed');
        }
    }
    const currentStep = document.querySelector(`.progress-step:nth-child(${stepNumber})`);
    if (currentStep) {
        currentStep.classList.add('active');
        currentStep.classList.remove('completed');
    }
    document.getElementById('progressText').textContent = message;
    const progressPercentage = (stepNumber / 4) * 100;
    updateProgressBar(progressPercentage);
}

function resetProgressSteps() {
    document.querySelectorAll('.progress-step').forEach(step => {
        step.classList.remove('active', 'completed');
    });
    const firstStep = document.querySelector('.progress-step:first-child');
    if(firstStep) firstStep.classList.add('active');
}

function updateProgressBar(percentage) {
    const fill = document.getElementById('progressFill');
    if(fill) fill.style.width = `${percentage}%`;
}

function simulateProcessingDelay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function showGeneratedVideo(videoData) {
    document.getElementById('videoGenerationProgress').style.display = 'none';
    document.getElementById('generatedVideoDisplay').style.display = 'block';

    // Set up the image display
    const imageDisplay = document.getElementById('krishnaImageDisplay');
    imageDisplay.src = videoData.background_image;

    // Populate the script text
    document.getElementById('generatedScript').textContent = videoData.script;

    // Update video details
    document.getElementById('videoDuration').textContent = formatDuration(videoData.length);
    document.getElementById('videoTimestamp').textContent = formatTimestamp(videoData.timestamp);
    document.getElementById('videoSetting').textContent = formatSetting(videoData.setting);
    
    // Set up the separate TTS audio player
    document.getElementById('krishnaAudioControls').style.display = 'flex';
    document.getElementById('playKrishnaAudioBtn').innerHTML = '<i class="fas fa-play"></i>';
    document.getElementById('audioTime').textContent = `0:00 / ${formatDuration(videoData.length)}`;
}

function formatDuration(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatTimestamp(isoString) {
    return new Date(isoString).toLocaleString();
}

function formatSetting(setting) {
    const settingNames = {
        'vrindavan': 'Vrindavan Forest',
        'kurukshetra': 'Kurukshetra Battlefield',
        'temple': 'Divine Temple',
        'cosmic': 'Cosmic Vision'
    };
    return settingNames[setting] || setting;
}

function playKrishnaGuidance() {
    if (!currentKrishnaVideo) return;
    const playBtn = document.getElementById('playKrishnaAudioBtn');
    if (speechSynth.speaking) {
        speechSynth.cancel();
        return;
    }

    krishnaAudioUtterance = new SpeechSynthesisUtterance(currentKrishnaVideo.audioScript);
    krishnaAudioUtterance.lang = 'en-US';

    // Standardized voice selection
    const bestVoice = selectBestVoice('en-US');
    if (bestVoice) {
        krishnaAudioUtterance.voice = bestVoice;
    }

    // Soft voice settings for Krishna's divine counsel
    krishnaAudioUtterance.volume = 0.9;
    krishnaAudioUtterance.rate = 0.85;
    krishnaAudioUtterance.pitch = 0.9; // Kept slightly lower for a deeper tone


    let audioProgressInterval;

    krishnaAudioUtterance.onstart = () => {
        playBtn.innerHTML = '<i class="fas fa-pause"></i>';
        const duration = currentKrishnaVideo.length;
        let elapsed = 0;
        updateAudioTime(elapsed, duration);
        audioProgressInterval = setInterval(() => {
            elapsed++;
            if (elapsed <= duration) {
                 updateAudioTime(elapsed, duration);
            } else {
                 clearInterval(audioProgressInterval);
            }
        }, 1000);
    };
    krishnaAudioUtterance.onend = () => {
        playBtn.innerHTML = '<i class="fas fa-play"></i>';
        clearInterval(audioProgressInterval);
        updateAudioTime(currentKrishnaVideo.length, currentKrishnaVideo.length);
        krishnaAudioUtterance = null; // Clear utterance
    };
    krishnaAudioUtterance.onerror = () => {
        playBtn.innerHTML = '<i class="fas fa-play"></i>';
        clearInterval(audioProgressInterval);
        showNotification('Error playing Krishna\'s guidance.', {type: 'error'});
    };

    speechSynth.speak(krishnaAudioUtterance);
}

function updateAudioTime(current, total) {
    document.getElementById('audioTime').textContent = `${formatDuration(current)} / ${formatDuration(total)}`;
}


function shareKrishnaVideo() {
    if (!currentKrishnaVideo) return;
    const shareText = `🌟 Divine Guidance from Lord Krishna 🌟\n\n"${currentKrishnaVideo.prompt}"\n\nKrishna's Wisdom:\n${currentKrishnaVideo.script}\n\n🕉️ Generated through AI Divine Guidance\nSetting: ${formatSetting(currentKrishnaVideo.setting)}\n\n✨ Experience Krishna's wisdom at Gita AI Guidance`.trim();
    copyToClipboard(shareText, 'Krishna\'s divine guidance copied to clipboard!');
}

function downloadVideo() {
    if (!currentKrishnaVideo) return;
    const content = `DIVINE GUIDANCE FROM LORD KRISHNA\n\nGenerated: ${formatTimestamp(currentKrishnaVideo.timestamp)}\nDuration: ${formatDuration(currentKrishnaVideo.length)}\nSetting: ${formatSetting(currentKrishnaVideo.setting)}\nStyle: ${currentKrishnaVideo.style}\n\nYOUR QUESTION:\n${currentKrishnaVideo.prompt}\n\nKRISHNA'S GUIDANCE:\n${currentKrishnaVideo.script}\n\n---\nGenerated by Gita AI Guidance\nExperience divine wisdom through AI`.trim();
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Krishna-Guidance-${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showNotification('Krishna\'s guidance script downloaded successfully!');
}

function saveToFavorites() {
    if (!currentKrishnaVideo) return;
    const favorites = JSON.parse(localStorage.getItem('krishnaVideoFavorites')) || [];
    const favoriteVideo = {
        id: Date.now(),
        prompt: currentKrishnaVideo.prompt,
        script: currentKrishnaVideo.script,
        audioScript: currentKrishnaVideo.audioScript,
        setting: currentKrishnaVideo.setting,
        style: currentKrishnaVideo.style,
        length: currentKrishnaVideo.length,
        timestamp: currentKrishnaVideo.timestamp
    };
    favorites.unshift(favoriteVideo);
    if (favorites.length > 20) {
        favorites.splice(20);
    }
    localStorage.setItem('krishnaVideoFavorites', JSON.stringify(favorites));
    showNotification('Added to your Krishna guidance collection!');
}

function createNewVideo() {
    currentKrishnaVideo = null;
    if (speechSynth.speaking) {
        speechSynth.cancel();
    }
    document.getElementById('krishnaPrompt').value = '';
    document.getElementById('videoLength').value = '120';
    document.getElementById('guidanceStyle').value = 'compassionate';
    document.querySelector('input[name="videoSetting"][value="vrindavan"]').checked = true;
    showVideoRequestForm();
}

function showVideoError(message) {
    const progressDiv = document.getElementById('videoGenerationProgress');
    const errorHTML = `
        <div class="video-error" style="text-align: center; padding: 40px;">
            <div class="krishna-avatar" style="background: linear-gradient(135deg, #e74c3c, #c0392b); margin: 0 auto 20px; width: 80px; height: 80px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 2rem;">
                <i class="fas fa-exclamation-triangle"></i>
            </div>
            <h4 style="color: #e74c3c; margin-bottom: 15px;">Unable to Generate Video</h4>
            <p style="color: #718096; margin-bottom: 25px;">${message}</p>
            <button onclick="showVideoRequestForm()" class="secondary-btn">
                <i class="fas fa-redo"></i> Try Again
            </button>
        </div>
    `;
    progressDiv.innerHTML = errorHTML;
    progressDiv.style.display = 'block';
}


// =================================================================================
// 11. FEATURE: AI VIDEO (Generic) - Deprecated/Placeholder
// =================================================================================

async function showVideoModal() {
    showNotification('This feature is integrated into the "Krishna AI Video" guidance. Please use that.', {type: 'info'});
}

function closeVideoModal() {
    document.getElementById('videoModal').style.display = 'none';
    document.getElementById('videoContainer').innerHTML = '';
}


// =================================================================================
// 12. UTILITY & HELPER FUNCTIONS (was 11)
// =================================================================================

function speakShloka(elementId) {
    // If the shloka button is clicked while it's playing, stop it.
    if (speechSynth.speaking && activeSpeechId === elementId) {
        speechSynth.cancel();
        activeSpeechId = null;
        return;
    }

    // Stop any other speech.
    speechSynth.cancel();

    const text = document.getElementById(elementId)?.textContent;
    if (!text) return;

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'hi-IN';

    const bestVoice = selectBestVoice('hi-IN');
    if (bestVoice) {
        utterance.voice = bestVoice;
    }

    utterance.volume = 0.8;
    utterance.rate = 0.75; 
    utterance.pitch = 0.95;

    // When speech ends, clear the active ID.
    utterance.onend = () => {
        activeSpeechId = null;
    };
    
    // Set the new active ID and start speaking.
    activeSpeechId = elementId;
    speechSynth.speak(utterance);
}

function speakText(elementId) {
    // If the button for the currently playing text is clicked again, stop the speech.
    if (speechSynth.speaking && activeSpeechId === elementId) {
        speechSynth.cancel();
        activeSpeechId = null;
        return;
    }
    
    // Stop any other speech that might be playing.
    speechSynth.cancel();
    
    const text = document.getElementById(elementId)?.textContent;
    if (!text) return;

    const utterance = new SpeechSynthesisUtterance(text);
    const languageMap = {
        'en': 'en-US', 'hi': 'hi-IN', 'te': 'te-IN', 'kn': 'kn-IN', 'ta': 'ta-IN',
        'sa': 'hi-IN', 'bn': 'bn-IN', 'mr': 'mr-IN', 'fr': 'fr-FR', 'or': 'en-IN', 'gu': 'gu-IN'
    };
    utterance.lang = languageMap[currentLanguage] || 'en-US';

    const bestVoice = selectBestVoice(utterance.lang);
    if (bestVoice) {
        utterance.voice = bestVoice;
    }

    utterance.volume = 0.8; 
    utterance.rate = 0.9;   
    utterance.pitch = 0.95; 

    // When speech ends, clear the active ID.
    utterance.onend = () => {
        activeSpeechId = null;
    };

    // Set the new active ID and start speaking.
    activeSpeechId = elementId;
    speechSynth.speak(utterance);
}

function shareWisdom() {
    if (!currentShloka) return;
    const shareText = `🕉️ Wisdom from the Bhagavad Gita 🕉️\n\nSanskrit: ${currentShloka.shloka}\n\nTranslation: ${currentShloka.translation}\n\nGuidance: ${currentShloka.personalized_guidance}\n\n✨ Generated by Gita AI Guidance`;
    copyToClipboard(shareText, 'Wisdom copied to clipboard!');
}

function sharePoetry() {
    if (!currentPoetry) return;
    const shareText = `🌸 Poetic Wisdom from the Gita 🌸\n\nStyle: ${currentPoetry.style}\n\n${currentPoetry.text}\n\n✨ From Gita AI Guidance`;
    copyToClipboard(shareText, 'Poetry copied to clipboard!');
}

function shareMantra() {
    if (!currentMantra) return;
    const shareText = `🕉️ Sacred Mantra: ${currentMantra.name} 🕉️\n\nSanskrit: ${currentMantra.sanskrit}\nMeaning: ${currentMantra.meaning}\n\n✨ From Gita AI Guidance`;
    copyToClipboard(shareText, 'Mantra copied to clipboard!');
}

function copyToClipboard(text, successMessage) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
            showNotification(successMessage);
        }).catch(err => {
            console.error('Async copy failed:', err);
            fallbackCopyToClipboard(text, successMessage);
        });
    } else {
        fallbackCopyToClipboard(text, successMessage);
    }
}

function fallbackCopyToClipboard(text, successMessage) {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed'; 
    textArea.style.top = '0';
    textArea.style.left = '0';
    textArea.style.opacity = '0';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    try {
        document.execCommand('copy');
        showNotification(successMessage);
    } catch (err) {
        console.error('Fallback copy failed', err);
        showNotification('Failed to copy text.', {type: 'error'});
    }
    document.body.removeChild(textArea);
}

function showNotification(message, options = {}) {
    const notification = document.createElement('div');
    const type = options.type || 'success';
    const colors = { success: '#4ade80', error: '#ff6b6b', info: '#4a90e2' };
    
    notification.style.cssText = `
        position: fixed; top: 20px; right: 20px; background: ${colors[type]}; color: white;
        padding: 15px 20px; border-radius: 10px; box-shadow: 0 5px 15px rgba(0,0,0,0.2);
        z-index: 9999; animation: slideInRight 0.3s ease-out; max-width: 350px;
    `;
    notification.textContent = message;
    document.body.appendChild(notification);

    setTimeout(() => {
        notification.style.animation = 'slideOutRight 0.3s ease-in';
        setTimeout(() => notification.remove(), 300);
    }, 4000);
}

// Modal functions
function showDeepDiveModal() { document.getElementById('deepDiveModal').style.display = 'flex'; }
function closeDeepDive() { document.getElementById('deepDiveModal').style.display = 'none'; }
function closePoetryModal() { document.getElementById('poetryModal').style.display = 'none'; speechSynth.cancel(); }
function closeMantrasModal() { document.getElementById('mantrasModal').style.display = 'none'; document.body.style.overflow = 'auto'; stopMantraPlayback(); }

function showAbout() { document.getElementById('aboutModal').style.display = 'flex'; }
function closeAbout() { document.getElementById('aboutModal').style.display = 'none'; }
function showPrivacy() { document.getElementById('privacyModal').style.display = 'flex'; }
function closePrivacy() { document.getElementById('privacyModal').style.display = 'none'; }
function showContact() { document.getElementById('contactModal').style.display = 'flex'; }
function closeContact() { document.getElementById('contactModal').style.display = 'none'; }

function showConfirmModal(title, message, callback) {
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmMessage').textContent = message;
    
    const modal = document.getElementById('confirmModal');
    modal.style.display = 'flex';
    
    confirmCallback = callback;
    
    document.getElementById('confirmOkBtn').onclick = () => {
        if (confirmCallback) confirmCallback(true);
        closeConfirmModal();
    };
    
    document.getElementById('confirmCancelBtn').onclick = () => {
        if (confirmCallback) confirmCallback(false);
        closeConfirmModal();
    };
}

function closeConfirmModal() {
    document.getElementById('confirmModal').style.display = 'none';
    confirmCallback = null;
}

// Add CSS keyframe animations to the document head
(function() {
    const style = document.createElement('style');
    style.textContent = `
        @keyframes slideInRight { from { transform: translateX(100%); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
        @keyframes slideOutRight { from { transform: translateX(0); opacity: 1; } to { transform: translateX(100%); opacity: 0; } }
    `;
    document.head.appendChild(style);
})();