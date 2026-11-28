import {scanMediaLibrary} from '../../scanMediaLibrary'
import useBookLibrary from '../store/booklibrary'
export default class BookScanner{private static instance=new BookScanner();static getInstance(){return this.instance}stopScan(){useBookLibrary().isScanning=false}async scanAllUsers(options:any={}){return scanMediaLibrary('book',options.userIdAllowList)}}
