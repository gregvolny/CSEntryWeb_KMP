#include "StdAfx.h"
#include "WasmHttpConnection.h"
#include "Host.h"
#include <zNetwork/SyncException.h>
#include <zNetwork/SyncListener.h>
#include <rxcpp/rx-lite.hpp>


namespace
{
    constexpr int NetworkErrorMessageNumber = 100101;


    [[noreturn]] void ThrowAsSyncException(const WebHost::Exception& exception, const std::string& url)
    {
        if( exception.IsCanceled() )
            throw SyncCancelException();

        // fetch gives one message ("Failed to fetch") whether the server could not be reached or it
        // refused a request from this page, so the message says both
        throw SyncError(NetworkErrorMessageNumber,
                        FormatText("%s (%s). The server could not be reached, or it does not allow requests from this web page (CORS).",
                                   exception.what(), url.c_str()));
    }


    std::string ReadUploadData(const HttpRequest& request)
    {
        std::string upload_data;

        if( request.upload_data == nullptr )
            return upload_data;

        if( request.upload_data_size_bytes > 0 )
            upload_data.reserve(static_cast<size_t>(request.upload_data_size_bytes));

        char buffer[16 * 1024];

        while( request.upload_data->good() )
        {
            request.upload_data->read(buffer, sizeof(buffer));
            const std::streamsize bytes_read = request.upload_data->gcount();

            if( bytes_read <= 0 )
                break;

            upload_data.append(buffer, static_cast<size_t>(bytes_read));
        }

        return upload_data;
    }
}


namespace
{
    // an engine source whose requests do not say always follows redirects
    template<typename T>
    bool FollowsRedirects(const T& request)
    {
        if constexpr( requires { request.follow_redirects; } )
        {
            return request.follow_redirects;
        }

        else
        {
            return true;
        }
    }
}


HttpResponse WasmHttpConnection::Request(const HttpRequest& request)
{
    if( m_syncListener != nullptr && m_syncListener->IsCanceled() )
        throw SyncCancelException();

    const std::string upload_data = ReadUploadData(request);

    const std::string request_json = WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("method", HttpRequestMethodToString(request.method))
                       .Write("url", request.url)
                       .Write("followRedirects", FollowsRedirects(request));

            json_writer.BeginArray("headers");

            for( const std::string& header : request.headers.GetHeaders() )
                json_writer.Write(header);

            json_writer.EndArray();
        });

    WebHost::HttpResult result = [&]()
    {
        try
        {
            return WebHost::HttpRequest(request_json, upload_data.data(), upload_data.size());
        }

        catch( const WebHost::Exception& exception )
        {
            ThrowAsSyncException(exception, request.url);
        }
    }();

    HttpResponse response(result.status);

    for( const std::string& header : result.headers )
        response.headers.Add(header);

    if( m_syncListener != nullptr && m_syncListener->GetProgressTotal() <= 0 )
    {
        const std::string content_length_text = response.headers.GetValue("Content-Length");

        if( !content_length_text.empty() )
        {
            const int64_t content_length = std::strtoll(content_length_text.c_str(), nullptr, 10);

            if( content_length > 0 )
                m_syncListener->SetProgressTotal(content_length);
        }
    }

    // the body is read as it is consumed, so that the listener sees the progress and can cancel
    response.body.observable = rxcpp::observable<>::create<std::string>(
        [body = std::move(result.body), sync_listener = m_syncListener, url = request.url](rxcpp::subscriber<std::string> subscriber)
        {
            try
            {
                int64_t total_bytes_read = 0;

                while( true )
                {
                    std::unique_ptr<WebHost::Blob> piece;

                    try
                    {
                        piece = body->Read();
                    }

                    catch( const WebHost::Exception& exception )
                    {
                        ThrowAsSyncException(exception, url);
                    }

                    if( piece == nullptr )
                        break;

                    std::string content(piece->GetSize(), '\0');
                    content.resize(piece->Read(content.data(), 0, content.size()));
                    piece.reset();

                    total_bytes_read += static_cast<int64_t>(content.size());

                    if( !content.empty() )
                        subscriber.on_next(std::move(content));

                    if( sync_listener != nullptr )
                    {
                        sync_listener->Progress(total_bytes_read);

                        if( sync_listener->IsCanceled() )
                            throw SyncCancelException();
                    }
                }

                subscriber.on_completed();
            }

            catch(...)
            {
                subscriber.on_error(std::current_exception());
            }
        });

    return response;
}
