from flask import Flask, request, jsonify
from flask_cors import CORS
import json
import random
import os
from sentence_transformers import SentenceTransformer
import chromadb
from groq import Groq
import numpy as np
import requests # Make sure to install requests: pip install requests
import time
from dotenv import load_dotenv # Import dotenv

load_dotenv() # Load environment variables from .env file

app = Flask(__name__)
CORS(app)


# --- Initialize models and databases ---
try:
    model = SentenceTransformer('all-MiniLM-L6-v2')
    client = chromadb.Client()
    collection = client.create_collection(name="gita_shlokas")
    
    # Initialize Groq client
    groq_api_key = os.getenv('GROQ_API_KEY')
    if not groq_api_key:
        raise ValueError("GROQ_API_KEY not found in .env file")
    groq_client = Groq(api_key=groq_api_key)
    
    # Load and embed shlokas
    with open('shlokas.json', 'r', encoding='utf-8') as f:
        shlokas_data = json.load(f)
    
    for i, shloka in enumerate(shlokas_data):
        text_to_embed = f"{shloka['shloka']} {shloka['translation']} {shloka['explanation']} {' '.join(shloka['keywords'])}"
        embedding = model.encode(text_to_embed)
        
        collection.add(
            embeddings=[embedding.tolist()],
            documents=[text_to_embed],
            metadatas=[{
                'index': i,
                'shloka': shloka['shloka'],
                'translation': shloka['translation'],
                'explanation': shloka['explanation'],
                'keywords': json.dumps(shloka['keywords'])
            }],
            ids=[f"shloka_{i}"]
        )
    
    print("Application initialized successfully!")
    
except Exception as e:
    print(f"Initialization error: {e}")
    shlokas_data = []

# --- Helper Functions ---

def is_guidance_query(user_query):
    """Check if the user query is seeking guidance using Groq."""
    try:
        prompt = f"""
        Analyze the following user query. Does it express a personal problem, a request for life advice, guidance, or a spiritual question?
        Respond with only "Yes" or "No".

        Query: "{user_query}"
        """
        completion = groq_client.chat.completions.create(
            messages=[
                {
                    "role": "system",
                    "content": "You are a text classifier. Your only job is to determine if a user's query is a request for life guidance. Respond with only 'Yes' or 'No'."
                },
                {
                    "role": "user",
                    "content": prompt,
                }
            ],
            model="llama3-8b-8192",
            max_tokens=5,
            temperature=0.0
        )
        response = completion.choices[0].message.content.strip().lower()
        print(f"Guidance check for '{user_query}': Groq says '{response}'") # for debugging
        return "yes" in response
    except Exception as e:
        print(f"Groq guidance check error: {e}")
        return True

def get_groq_response(prompt, max_tokens=500, is_json=False):
    """Get response from Groq API with error handling and JSON mode."""
    try:
        extra_params = {}
        if is_json:
            extra_params['response_format'] = {"type": "json_object"}

        completion = groq_client.chat.completions.create(
            messages=[{"role": "user", "content": prompt}],
            model="llama3-8b-8192",
            max_tokens=max_tokens,
            temperature=0.7,
            **extra_params
        )
        return completion.choices[0].message.content
    except Exception as e:
        print(f"Groq API error: {e}")
        return "I apologize, but I'm currently unable to provide personalized guidance. Please try again later."

# --- Main API Endpoints ---

@app.route('/get_shloka', methods=['POST'])
def get_shloka():
    try:
        data = request.get_json()
        user_query = data.get('query', '')
        if not user_query:
            return jsonify({'error': 'Query is required'}), 400

        if not is_guidance_query(user_query):
            return jsonify({
                'error': 'out_of_context',
                'message': 'It appears you are not asking for guidance. This AI provides wisdom from the Bhagavad Gita for life\'s challenges. Please share a concern or question.'
            }), 200

        query_embedding = model.encode(user_query)
        results = collection.query(query_embeddings=[query_embedding.tolist()], n_results=1)
        
        if not results['metadatas'] or not results['metadatas'][0]:
            return jsonify({'error': 'No relevant shloka found'}), 404
        
        metadata = results['metadatas'][0][0]
        shloka_index = metadata['index']
        shloka_data = shlokas_data[shloka_index]
        
        guidance_prompt = f"""
        Based on this user's concern: "{user_query}"
        And this shloka from the Bhagavad Gita:
        Sanskrit: {shloka_data['shloka']}
        Translation: {shloka_data['translation']}
        Explanation: {shloka_data['explanation']}
        
        Provide personalized, compassionate guidance that connects the user's specific situation to the wisdom of this shloka. Keep it practical and inspiring, around 150-200 words.
        """
        personalized_guidance = get_groq_response(guidance_prompt)
        
        response = {
            'shloka': shloka_data['shloka'],
            'translation': shloka_data['translation'],
            'explanation': shloka_data['explanation'],
            'personalized_guidance': personalized_guidance,
            'keywords': shloka_data['keywords']
        }
        return jsonify(response)
        
    except Exception as e:
        return jsonify({'error': f'Server error: {str(e)}'}), 500

@app.route('/generate_krishna_video', methods=['POST'])
def generate_krishna_video():
    try:
        data = request.get_json()
        user_prompt = data.get('prompt', '')
        video_length = data.get('length', 120)  # Default 2 minutes
        setting = data.get('setting', 'vrindavan') # Get video setting
        
        if not user_prompt:
            return jsonify({'error': 'Prompt is required'}), 400
        
        # --- Use the single available image for all settings ---
        background_image_url = 'smavad.jpg'

        # Generate Krishna's guidance script using Groq
        script_prompt = f"""
        You are Lord Krishna from the Bhagavad Gita. A devotee has asked for your guidance: "{user_prompt}"

        Your response must begin *exactly* with the word "Parth," followed by your divine counsel. Do not use any other opening or greeting.

        **Crucial instruction: Your guidance should seamlessly integrate the wisdom of the Bhagavad Gita without ever mentioning chapter or verse numbers (e.g., do NOT use text like "Bhagavad Gita 2.2"). The teachings should feel like your own words.**

        Create a compassionate and wise response that includes:
        1. Direct counsel addressing their concern, as if speaking to Arjuna (Parth).
        2. Relevant teachings from the Bhagavad Gita woven naturally into the guidance.
        3. Practical, spiritual steps for their situation.
        4. Divine encouragement and blessings.
        5. A conclusion that instills hope and clarity.
        
        Write in the first person as Krishna. Your tone should be personal, loving, profound, calm, and authoritative.
        The response should be suitable for a {video_length} second video (approximately 250-300 words).
        """
        
        krishna_script = get_groq_response(script_prompt, max_tokens=600)
        
        # Generate video description for AI video generation
        video_description = f"""
        Create a serene spiritual image featuring Lord Krishna in a peaceful setting. 
        Krishna should appear as a divine, compassionate figure with traditional blue skin, 
        peacock feather crown, and flowing robes. The background should be tranquil - 
        selected setting: {setting}.
        
        The mood should be:
        - Peaceful and divine
        - Warm golden lighting
        - Soft, ethereal atmosphere
        - Krishna speaking with gentle gestures
        - Traditional Indian spiritual aesthetic
        
        Style: Cinematic, spiritual, high quality, photorealistic
        """
        
        # We return the script and the background image URL
        response_data = {
            'script': krishna_script,
            'video_description': video_description,
            'estimated_duration': video_length,
            'background_image': background_image_url, # Contains the single image path
            'audio_script': krishna_script.replace('[PAUSE]', '... '),  # Clean script for TTS
            'status': 'image_generated',
            'message': 'Krishna\'s guidance image and script have been generated.'
        }
        
        return jsonify(response_data)
        
    except Exception as e:
        return jsonify({'error': f'Video generation error: {str(e)}'}), 500

@app.route('/generate_video_tts', methods=['POST'])
def generate_video_tts():
    try:
        data = request.get_json()
        script = data.get('script', '')
        voice_style = data.get('voice_style', 'divine')
        
        if not script:
            return jsonify({'error': 'Script is required'}), 400
        
        # Clean the script for TTS
        clean_script = script.replace('[PAUSE]', '... ')
        
        # In production, you would integrate with a TTS service
        tts_instructions = {
            'script': clean_script,
            'voice_settings': {
                'voice': 'male, deep, calm, authoritative',
                'speed': 0.8,
                'pitch': 'slightly lower',
                'emotion': 'wise, compassionate, divine'
            },
            'processing_notes': 'Would generate high-quality divine voice audio in production',
            'estimated_audio_length': len(clean_script.split()) * 0.5  # Rough estimate
        }
        
        return jsonify(tts_instructions)
        
    except Exception as e:
        return jsonify({'error': f'TTS generation error: {str(e)}'}), 500

@app.route('/random_shloka', methods=['GET'])
def random_shloka():
    try:
        if not shlokas_data:
            return jsonify({'error': 'No shlokas available'}), 500
        
        random_shloka = random.choice(shlokas_data)
        
        guidance_prompt = f"""
        Provide inspiring daily wisdom based on this shloka from the Bhagavad Gita:
        Sanskrit: {random_shloka['shloka']}
        Translation: {random_shloka['translation']}
        Explanation: {random_shloka['explanation']}
        
        Create a motivational message for someone starting their day, connecting this ancient wisdom to modern life. Keep it uplifting and practical, around 150 words.
        """
        daily_guidance = get_groq_response(guidance_prompt)
        
        response = {
            'shloka': random_shloka['shloka'],
            'translation': random_shloka['translation'],
            'explanation': random_shloka['explanation'],
            'personalized_guidance': daily_guidance,
            'keywords': random_shloka['keywords']
        }
        return jsonify(response)
        
    except Exception as e:
        return jsonify({'error': f'Server error: {str(e)}'}), 500

@app.route('/translate', methods=['POST'])
def translate_text():
    try:
        data = request.get_json()
        text = data.get('text', '')
        target_language = data.get('target_language', 'en')
        
        if not text:
            return jsonify({'error': 'Text is required'}), 400
        
        language_names = {
            'hi': 'Hindi', 'en': 'English', 'fr': 'French', 'te': 'Telugu',
            'ta': 'Tamil', 'pb': 'Punjabi', 'ka': 'Kannada', 'sa': 'Sanskrit',
            'bn': 'Bengali', 'ma': 'Marathi', 'gu': 'Gujarati', 'or': 'Odia'
        }
        
        target_lang_name = language_names.get(target_language, 'English')
        
        if target_language == 'en':
            return jsonify({'translated_text': text})
        
        translation_prompt = f"""
        Translate the following text to {target_lang_name}. Maintain the spiritual and philosophical tone:
        
        "{text}"
        
        Provide only the translation, no additional commentary.
        """
        translated_text = get_groq_response(translation_prompt, max_tokens=800)
        return jsonify({'translated_text': translated_text})
        
    except Exception as e:
        return jsonify({'error': f'Translation error: {str(e)}'}), 500

@app.route('/deep_dive', methods=['POST'])
def deep_dive():
    try:
        data = request.get_json()
        concept = data.get('concept', '')
        
        if not concept:
            return jsonify({'error': 'Concept is required'}), 400
        
        deep_dive_prompt = f"""
        Provide a comprehensive philosophical exploration of the concept "{concept}" from the Bhagavad Gita's perspective.
        
        Include:
        1. The core meaning and significance
        2. How it connects to other key concepts in the Gita
        3. Practical applications in modern life
        4. Related verses or teachings
        5. Common misconceptions and clarifications
        
        Make it educational yet accessible, around 400-500 words.
        """
        deep_explanation = get_groq_response(deep_dive_prompt, max_tokens=800)
        return jsonify({'deep_explanation': deep_explanation})
        
    except Exception as e:
        return jsonify({'error': f'Deep dive error: {str(e)}'}), 500

@app.route('/poetry_mode', methods=['POST'])
def poetry_mode():
    try:
        data = request.get_json()
        shloka_text = data.get('shloka', '')
        translation = data.get('translation', '')
        explanation = data.get('explanation', '')
        style = data.get('style', 'modern')
        
        if not shloka_text or not translation:
            return jsonify({'error': 'Shloka and translation are required'}), 400
        
        style_instructions = {
            'modern': 'Create a modern, accessible poem with contemporary language and relatable metaphors',
            'classical': 'Write in a classical style with elevated language, similar to traditional devotional poetry',
            'haiku': 'Compose a series of 3-5 haiku that capture the essence of this teaching',
            'free-verse': 'Create a free-verse poem with natural rhythm and vivid imagery',
            'sonnet': 'Write a Shakespearean sonnet that explores the deeper meaning',
            'spoken-word': 'Create a spoken-word style poem with rhythm and contemporary references'
        }
        
        poetry_prompt = f"""
        Transform the following wisdom from the Bhagavad Gita into a beautiful, inspiring poem.
        
        Original Shloka: {shloka_text}
        Translation: {translation}
        Explanation: {explanation}
        
        Style: {style_instructions.get(style, style_instructions['modern'])}
        
        Create a poem that:
        - Captures the spiritual essence and wisdom of the original
        - Is emotionally resonant and inspiring
        - Uses beautiful, evocative language
        - Connects ancient wisdom to modern life
        - Is approximately 12-20 lines long (unless haiku style)
        
        Focus on the emotional and spiritual impact rather than literal translation.
        """
        poetic_interpretation = get_groq_response(poetry_prompt, max_tokens=600)
        
        return jsonify({
            'poetic_interpretation': poetic_interpretation,
            'style': style
        })
        
    except Exception as e:
        return jsonify({'error': f'Poetry generation error: {str(e)}'}), 500

@app.route('/health', methods=['GET'])
def health_check():
    return jsonify({'status': 'healthy', 'shlokas_loaded': len(shlokas_data)})

# --- NEW FEATURE ENDPOINTS ---

@app.route('/analyze_journal', methods=['POST'])
def analyze_journal():
    data = request.get_json()
    entries = data.get('entries', [])
    if not entries:
        return jsonify({'error': 'No entries provided'}), 400
    
    entries_text = "\n".join([f"- {entry}" for entry in entries])
    prompt = f"""
    Analyze these journal entries: {entries_text}.
    Identify the recurring emotional state, the core life topic, and suggest a single keyword from Bhagavad Gita's philosophy that could help.
    Respond ONLY with a valid JSON object with keys: "emotion", "topic", "suggestion", "summary". The summary should be a brief, gentle observation.
    """
    
    analysis_str = get_groq_response(prompt, is_json=True)
    try:
        return jsonify(json.loads(analysis_str))
    except json.JSONDecodeError:
        print(f"Failed to parse LLM JSON response for journal: {analysis_str}")
        return jsonify({"error": "Failed to get a valid analysis from the AI."}), 500

@app.route('/generate_meditation', methods=['POST'])
def generate_meditation():
    data = request.get_json()
    prompt = prompt = f"""

You are a calm, wise meditation guide. Your task is to generate a spoken meditation script. The user is struggling with: "{data['query']}". The guiding wisdom for them is: "{data['translation']}".



Create a 3-minute guided meditation script based on this.



**Crucial Rules:**

1. To indicate a timed pause, you MUST use the format `[PAUSE:XX]` where XX is the number of seconds for the silence (e.g., `[PAUSE:30]`).

2. Do NOT write any other descriptive text in brackets like "[Soothing voice]". Only use the `[PAUSE:XX]` format for pauses.

3. The rest of the script should only be the words that are to be spoken.



**Script Structure:**

- Begin with grounding breaths, followed by a `[PAUSE:15]`.

- Weave the wisdom ("{data['translation']}") into their specific problem ("{data['query']}"). Use `[PAUSE:20]` or `[PAUSE:30]` for reflection.

- End with a powerful, reassuring affirmation.

"""
    script = get_groq_response(prompt)
    return jsonify({'meditation_script': script})

if __name__ == '__main__':
    app.run(debug=True, port=5000)