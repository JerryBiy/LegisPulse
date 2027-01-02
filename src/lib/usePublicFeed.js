import {useQuery,useQueryClient} from '@tanstack/react-query'
import {mergeFeed} from './publicFeeds'

export function usePublicFeed(url,saved){
  const client=useQueryClient()
  const query=useQuery({
    queryKey:['public-feed',url],staleTime:900000,refetchInterval:900000,retry:false,
    queryFn:async({signal,queryKey})=>{
      const res=await fetch(url,{signal})
      if(!res.ok)throw Error('Updates unavailable')
      const update=await res.json()
      const previous=client.getQueryData(queryKey)
      const last=previous&&typeof previous==='object'&&'sources' in previous?previous.sources:saved
      return {sources:mergeFeed(last,update),xEnabled:update?.xEnabled===true}
    }
  })
  const sources=query.data?.sources||saved
  return {...query,sources:query.isError?mergeFeed(sources,null):sources}
}
