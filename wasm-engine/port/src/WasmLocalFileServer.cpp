#include "StdAfx.h"
#include "WasmLocalFileServer.h"
#include <WASM/WasmController.h>
#include <zToolsO/Encoders.h>
#include <zHtml/LocalhostUrl.h>


namespace
{
    std::string BaseUrl = "http://localhost/";
    std::unique_ptr<WasmLocalFileServer> Instance;
}


WasmLocalFileServer::WasmLocalFileServer(const std::string& base_url)
    :   PortableLocalFileServer(base_url + std::string(LocalhostUrl::WasmBaseUrlSuffix_sv))
{
}


WasmLocalFileServer& WasmLocalFileServer::GetInstance()
{
    if( Instance == nullptr )
        Instance.reset(new WasmLocalFileServer(BaseUrl));

    return *Instance;
}


void WasmLocalFileServer::SetBaseUrl(std::string base_url)
{
    if( Instance != nullptr || base_url.empty() )
        return;

    if( base_url.back() != '/' )
        base_url.push_back('/');

    BaseUrl = std::move(base_url);
}


const std::string& WasmLocalFileServer::GetBaseUrl()
{
    return BaseUrl;
}


std::optional<WasmLocalFileServer::File> WasmLocalFileServer::GetFile(std::string_view url_or_path_sv)
{
    // remove the part of the URL that precedes the path of the mapping
    const std::string prefix = BaseUrl + std::string(LocalhostUrl::WasmBaseUrlSuffix_sv);

    if( url_or_path_sv.starts_with(prefix) )
    {
        url_or_path_sv.remove_prefix(prefix.length());
    }

    else
    {
        const size_t suffix_pos = url_or_path_sv.find(LocalhostUrl::WasmBaseUrlSuffix_sv);

        if( suffix_pos != std::string_view::npos && ( suffix_pos == 0 || url_or_path_sv[suffix_pos - 1] == '/' ) )
            url_or_path_sv.remove_prefix(suffix_pos + LocalhostUrl::WasmBaseUrlSuffix_sv.length());
    }

    // the query and the fragment are for the page, not for the server
    const size_t query_or_fragment_pos = url_or_path_sv.find_first_of("?#");

    if( query_or_fragment_pos != std::string_view::npos )
        url_or_path_sv = url_or_path_sv.substr(0, query_or_fragment_pos);

    const std::string path = Encoders::FromPercentEncoding(url_or_path_sv);

    try
    {
        File file;
        VirtualFileMappingResponse response(&file);

        if( PortableLocalFileServer::GetVirtualFile(path, response) && file.content != nullptr )
            return file;
    }

    catch( const CSProException& )
    {
        // the file could not be read; the page gets a 404
    }

    return std::nullopt;
}


// --------------------------------------------------------------------------
// WasmController
// --------------------------------------------------------------------------

WasmController& WasmController::GetInstance()
{
    static WasmController controller;
    return controller;
}


PortableLocalFileServer& WasmController::GetLocalFileServer()
{
    return WasmLocalFileServer::GetInstance();
}


// --------------------------------------------------------------------------
// VirtualFileMappingResponse (the functions that each platform defines)
// --------------------------------------------------------------------------

void VirtualFileMappingResponse::SetContent(const void* const content_data, const size_t content_size, const std::string& content_type)
{
    ASSERT(content_data != nullptr || content_size == 0);
    const std::byte* const bytes = static_cast<const std::byte*>(content_data);

    SetContent(std::make_shared<const std::vector<std::byte>>(bytes, bytes + content_size), content_type);
}


void VirtualFileMappingResponse::SetContent(std::shared_ptr<const std::vector<std::byte>> content, const std::string& content_type)
{
    WasmLocalFileServer::File& file = *static_cast<WasmLocalFileServer::File*>(m_responseObject);

    file.content = std::move(content);
    file.content_type = content_type;
}
