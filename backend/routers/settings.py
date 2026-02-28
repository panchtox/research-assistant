from fastapi import APIRouter
from pydantic import BaseModel
from config import read_env_settings, write_env_settings

router = APIRouter()


class Settings(BaseModel):
    llm_provider: str = "openai_compatible_chat"
    llm_api_key: str = ""
    llm_base_url: str = "https://api.openai.com/v1"
    llm_model: str = "gpt-4o"
    embedding_api_url: str = "https://api.openai.com/v1/embeddings"
    embedding_model: str = "text-embedding-3-large"
    embedding_api_key: str = ""


@router.get("", response_model=Settings)
def get_settings():
    data = read_env_settings()
    return Settings(**data)


@router.put("", response_model=dict)
def update_settings(body: Settings):
    write_env_settings(body.model_dump())
    return {"ok": True}
